//! Uygulama tarafı: oturum sunucusuna bağlanır (yoksa başlatır).
//!
//! - `Control`: tek, paylaşılan bağlantı — liste, oluşturma, sonlandırma ve olaylar.
//! - `Attachment`: ekrandaki her terminal bölmesi için ayrı bağlantı; geçmiş yalnızca ona oynatılır.

use super::protocol::{
    CONTROL, CreateSpec, Event, INPUT, Leftover, OUTPUT, PROTOCOL_VERSION, Request, SessionInfo,
    read_frame, write_frame, write_json,
};
use interprocess::local_socket::{Stream, prelude::*};
use std::collections::HashMap;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

type Pending = Arc<Mutex<HashMap<u64, mpsc::Sender<Result<String, String>>>>>;

fn connect(socket: &Path) -> io::Result<Stream> {
    Stream::connect(super::socket_name(socket)?)
}

/// Sunucu ayakta mı (bağlanıp hemen kapatır).
pub fn probe(socket: &Path) -> io::Result<()> {
    connect(socket).map(drop)
}

/// Bağlanır; sunucu yoksa başlatıp 3 sn'ye kadar bekler.
fn connect_or_spawn(socket: &Path) -> io::Result<Stream> {
    if let Ok(s) = connect(socket) {
        return Ok(s);
    }
    super::spawn_host(socket)?;
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match connect(socket) {
            Ok(s) => return Ok(s),
            Err(e) if Instant::now() >= deadline => return Err(e),
            Err(_) => std::thread::sleep(Duration::from_millis(50)),
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct HostState {
    pub sessions: Vec<SessionInfo>,
    pub leftovers: Vec<Leftover>,
}

pub struct Control {
    socket: PathBuf,
    writer: Mutex<Box<dyn Write + Send>>,
    pending: Pending,
    next_req: AtomicU64,
    connected: Arc<AtomicBool>,
    pub state: Arc<Mutex<HostState>>,
}

impl Control {
    /// `on_event`: Sessions / Exit olayları; `on_close`: bağlantı koptu (sunucu öldü).
    pub fn connect(
        socket: &Path,
        on_event: impl Fn(&Event) + Send + 'static,
        on_close: impl FnOnce() + Send + 'static,
    ) -> io::Result<Arc<Self>> {
        let mut stream = connect_or_spawn(socket)?;
        write_json(
            &mut stream,
            &Request::Hello {
                version: PROTOCOL_VERSION,
            },
        )?;
        let (kind, _, body) = read_frame(&mut stream)?;
        let hello = (kind == CONTROL)
            .then(|| serde_json::from_slice::<Event>(&body).ok())
            .flatten();
        if let Some(Event::Hello { version, .. }) = hello
            && version != PROTOCOL_VERSION
        {
            // Güncellemeden kalma eski sunucu: oturumu yoksa kapanır ve yenisi başlatılır.
            write_json(&mut stream, &Request::ShutdownIfIdle)?;
            drop(stream);
            std::thread::sleep(Duration::from_millis(300));
            stream = connect_or_spawn(socket)?;
            write_json(
                &mut stream,
                &Request::Hello {
                    version: PROTOCOL_VERSION,
                },
            )?;
            let _ = read_frame(&mut stream)?;
        }

        let tx = super::SharedStream(Arc::new(stream));
        let mut rx = tx.clone();
        let pending: Pending = Arc::default();
        let state: Arc<Mutex<HostState>> = Arc::default();
        let connected = Arc::new(AtomicBool::new(true));
        let control = Arc::new(Self {
            socket: socket.to_path_buf(),
            writer: Mutex::new(Box::new(tx)),
            pending: Arc::clone(&pending),
            next_req: AtomicU64::new(1),
            connected: Arc::clone(&connected),
            state: Arc::clone(&state),
        });

        std::thread::Builder::new()
            .name("host-control".into())
            .spawn(move || {
                while let Ok((kind, _, body)) = read_frame(&mut rx) {
                    if kind != CONTROL {
                        continue;
                    }
                    let Ok(ev) = serde_json::from_slice::<Event>(&body) else {
                        continue;
                    };
                    match &ev {
                        Event::Created { req, id } => {
                            if let Some(tx) = pending
                                .lock()
                                .unwrap_or_else(|e| e.into_inner())
                                .remove(req)
                            {
                                let _ = tx.send(Ok(id.clone()));
                            }
                        }
                        Event::Error {
                            req: Some(req),
                            message,
                        } => {
                            if let Some(tx) = pending
                                .lock()
                                .unwrap_or_else(|e| e.into_inner())
                                .remove(req)
                            {
                                let _ = tx.send(Err(message.clone()));
                            }
                        }
                        Event::Sessions { list, leftovers } => {
                            let mut s = state.lock().unwrap_or_else(|e| e.into_inner());
                            s.sessions.clone_from(list);
                            s.leftovers.clone_from(leftovers);
                        }
                        _ => {}
                    }
                    on_event(&ev);
                }
                connected.store(false, Ordering::Relaxed);
                on_close();
            })?;
        Ok(control)
    }

    pub fn socket(&self) -> &Path {
        &self.socket
    }

    pub fn is_connected(&self) -> bool {
        self.connected.load(Ordering::Relaxed)
    }

    fn send(&self, req: &Request) -> io::Result<()> {
        let mut w = self.writer.lock().unwrap_or_else(|e| e.into_inner());
        write_json(&mut *w, req)
    }

    /// Yeni terminal oturumu; kimliğini döndürür.
    pub fn create(&self, spec: CreateSpec) -> Result<String, String> {
        let req = self.next_req.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(req, tx);
        self.send(&Request::Create { req, spec })
            .map_err(|e| e.to_string())?;
        let res = rx
            .recv_timeout(Duration::from_secs(10))
            .map_err(|_| "oturum sunucusu cevap vermedi".to_string());
        self.pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&req);
        res?
    }

    pub fn kill(&self, id: &str) -> io::Result<()> {
        self.send(&Request::Kill { id: id.into() })
    }

    pub fn kill_leftover(&self, pid: u32) -> io::Result<()> {
        self.send(&Request::KillLeftover { pid })
    }

    pub fn snapshot(&self) -> HostState {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

/// Ekrandaki bir terminal bölmesinin oturuma bağlantısı.
///
/// Yazma (girdi, boyut, ayrılma) ayrı bir iş parçacığında sırayla yapılır: `input`/`resize` hiç
/// beklemez. Ön plandaki program stdin okumazsa sunucu PTY'ye yazarken takılır, soket dolar; o zaman
/// yalnızca bu bölmenin yazıcısı bekler, `term_input`'u çağıran ana iş parçacığı değil.
pub struct Attachment {
    id: String,
    writer: Mutex<mpsc::Sender<Vec<u8>>>,
}

impl Attachment {
    /// Önce geçmiş, sonra canlı çıktı `on_output`'a gelir. Oturum biter ya da bağlantı koparsa `on_end`.
    pub fn open(
        socket: &Path,
        id: &str,
        on_output: impl Fn(Vec<u8>) + Send + 'static,
        on_end: impl FnOnce() + Send + 'static,
    ) -> io::Result<Self> {
        let mut stream = connect(socket)?;
        write_json(
            &mut stream,
            &Request::Hello {
                version: PROTOCOL_VERSION,
            },
        )?;
        write_json(&mut stream, &Request::Attach { id: id.into() })?;
        let tx = super::SharedStream(Arc::new(stream));
        let mut rx = tx.clone();
        let sid = id.to_string();
        // Okuyucu soketi boşaltır, birleştirici sayfaya gönderir: yavaş bir sayfa soketi tıkamaz.
        let (out_tx, out_rx) = mpsc::channel::<Piece>();
        std::thread::Builder::new()
            .name(format!("attach-out-{id}"))
            .spawn(move || coalesce(&out_rx, on_output, on_end))?;
        std::thread::Builder::new()
            .name(format!("attach-{id}"))
            .spawn(move || {
                // Oturum bitse de bağlantı kapanana (ya da Detached gelene) kadar okumaya devam edilir:
                // okunmayan soket dolarsa sunucu bu istemciye yazamaz ve onu düşürmek zorunda kalır.
                let mut ended = false;
                while let Ok((kind, fid, body)) = read_frame(&mut rx) {
                    if kind == OUTPUT && fid == sid {
                        if !ended {
                            let _ = out_tx.send(Piece::Out(body));
                        }
                    } else if kind == CONTROL {
                        let end = match serde_json::from_slice::<Event>(&body) {
                            Ok(Event::Exit { id, .. }) => id == sid,
                            Ok(Event::Detached { id }) if id == sid => {
                                // Bölme kapatıldı: oturum yaşıyor, bitiş bildirilmez.
                                let _ = out_tx.send(Piece::Detached);
                                return;
                            }
                            Ok(Event::Error { req: None, .. }) => true,
                            _ => false,
                        };
                        if end && !ended {
                            ended = true;
                            let _ = out_tx.send(Piece::End);
                        }
                    }
                }
                // Bağlantı koptu
                let _ = out_tx.send(Piece::End);
            })?;
        let (frames, queue) = mpsc::channel::<Vec<u8>>();
        let mut w = tx;
        std::thread::Builder::new()
            .name(format!("attach-w-{id}"))
            .spawn(move || {
                // Gönderen düşünce (Attachment bırakıldı, Detach kuyruğa girmişti) biter.
                for frame in queue {
                    if w.write_all(&frame).and_then(|()| w.flush()).is_err() {
                        break;
                    }
                }
            })?;
        Ok(Self {
            id: id.into(),
            writer: Mutex::new(frames),
        })
    }

    /// Çerçeveyi yazıcı kuyruğuna koyar (beklemez). Yazıcı bittiyse bağlantı kopmuştur.
    fn queue(&self, frame: Vec<u8>) -> io::Result<()> {
        self.writer
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .send(frame)
            .map_err(|_| io::Error::new(io::ErrorKind::BrokenPipe, "bağlantı kapandı"))
    }

    pub fn input(&self, bytes: &[u8]) -> io::Result<()> {
        let mut frame = Vec::with_capacity(bytes.len() + self.id.len() + 7);
        write_frame(&mut frame, INPUT, &self.id, bytes)?;
        self.queue(frame)
    }

    pub fn resize(&self, cols: u16, rows: u16) -> io::Result<()> {
        let mut frame = Vec::new();
        write_json(
            &mut frame,
            &Request::Resize {
                id: self.id.clone(),
                cols,
                rows,
            },
        )?;
        self.queue(frame)
    }
}

/// Okuyucudan birleştiriciye.
enum Piece {
    Out(Vec<u8>),
    /// Oturum bitti ya da bağlantı koptu: `on_end`
    End,
    /// Bölme ayrıldı: sessizce dur
    Detached,
}

/// Çıktı arka arkaya geliyorsa bu pencerede birikir (sayfaya saniyede en fazla ~125 mesaj).
const COALESCE_WINDOW: Duration = Duration::from_millis(8);
/// Tek mesajın üst sınırı.
const COALESCE_MAX: usize = 64 * 1024;

/// PTY çıktısını sayfaya iletir. macOS PTY'si okumada ~1 KB verir: `cat` ya da hızlı bir derleme saniyede
/// binlerce küçük parça üretir ve her biri ayrı bir IPC mesajıdır (ana iş parçacığı + xterm.write). Boşta
/// gelen ilk parça (tuş yankısı) beklemeden gider; yoğun akışta parçalar birleştirilir. Bitiş (`End`) yalnızca
/// önceki çıktı gönderildikten sonra bildirilir.
fn coalesce(rx: &mpsc::Receiver<Piece>, on_output: impl Fn(Vec<u8>), on_end: impl FnOnce()) {
    let mut last_send: Option<Instant> = None;
    // Sonraki adım: None = devam, Some(true) = on_end, Some(false) = sessizce dur
    let mut stop: Option<bool> = None;
    while stop.is_none() {
        let mut buf = match rx.recv() {
            Ok(Piece::Out(b)) => b,
            Ok(Piece::End) => {
                stop = Some(true);
                break;
            }
            Ok(Piece::Detached) | Err(_) => {
                stop = Some(false);
                break;
            }
        };
        // Hazırdakileri hemen al; yoğun akıştaysak pencere boyunca bekle.
        let burst = last_send.is_some_and(|t| t.elapsed() < COALESCE_WINDOW);
        let deadline = Instant::now() + COALESCE_WINDOW;
        while buf.len() < COALESCE_MAX {
            let next = if burst {
                match deadline.checked_duration_since(Instant::now()) {
                    Some(left) => rx.recv_timeout(left).ok(),
                    None => None,
                }
            } else {
                rx.try_recv().ok()
            };
            match next {
                Some(Piece::Out(b)) => buf.extend_from_slice(&b),
                Some(Piece::End) => {
                    stop = Some(true);
                    break;
                }
                Some(Piece::Detached) => {
                    stop = Some(false);
                    break;
                }
                None => break,
            }
        }
        on_output(buf);
        last_send = Some(Instant::now());
    }
    if stop == Some(true) {
        on_end();
    }
}

impl Drop for Attachment {
    fn drop(&mut self) {
        // Sunucu "Detached" ile cevap verir; okuma iş parçacığı onu alınca biter ve bağlantı kapanır.
        // Kuyruktaki girdiler önce yazılır, ardından yazıcı iş parçacığı kendiliğinden biter.
        let mut frame = Vec::new();
        if write_json(
            &mut frame,
            &Request::Detach {
                id: self.id.clone(),
            },
        )
        .is_ok()
        {
            let _ = self.queue(frame);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Birleştiriciyi çalıştırır; (gönderilen mesajlar, on_end çağrıldı mı).
    fn run(pieces: Vec<Piece>) -> (Vec<Vec<u8>>, bool) {
        let (tx, rx) = mpsc::channel();
        for p in pieces {
            tx.send(p).unwrap();
        }
        drop(tx);
        let out = Mutex::new(Vec::new());
        let mut ended = false;
        coalesce(&rx, |b| out.lock().unwrap().push(b), || ended = true);
        (out.into_inner().unwrap(), ended)
    }

    #[test]
    fn ready_pieces_are_merged_in_order_and_end_comes_last() {
        let (out, ended) = run(vec![
            Piece::Out(b"ab".to_vec()),
            Piece::Out(b"cd".to_vec()),
            Piece::Out(b"e".to_vec()),
            Piece::End,
        ]);
        assert_eq!(out.concat(), b"abcde");
        assert_eq!(out.len(), 1);
        assert!(ended);
    }

    #[test]
    fn detach_stops_without_end() {
        let (out, ended) = run(vec![Piece::Out(b"x".to_vec()), Piece::Detached]);
        assert_eq!(out.concat(), b"x");
        assert!(!ended);
    }

    #[test]
    fn messages_are_capped() {
        let big = vec![7u8; COALESCE_MAX];
        let (out, ended) = run(vec![
            Piece::Out(big.clone()),
            Piece::Out(big.clone()),
            Piece::Out(b"tail".to_vec()),
            Piece::End,
        ]);
        assert_eq!(out.len(), 3);
        assert_eq!(out.concat().len(), 2 * COALESCE_MAX + 4);
        assert!(ended);
    }
}
