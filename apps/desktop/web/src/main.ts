import { mount } from 'svelte'
import './app.css'
// İmza tema yazı tipi (SIL OFL 1.1, pakette): yalnızca imza tema etiketlerde kullanınca yüklenir
import '@fontsource/space-grotesk/700.css'
import './themes/signature.css'
import { applyTokens } from './themes/apply'
import { deriveTheme } from './themes/derive'
import { themes } from './themes/store.svelte'
import { installErrorLog, installUiBeat } from './lib/errors'

// Token'lar bileşenler bağlanmadan önce yazılır: seçili tema (localStorage) + yazı tipi/boyutu. Varsayılan
// temanın değerleri tokens.css'te de var; açılışta renk sıçramaz.
themes.init()

// Yakalanmayan hatalar yerel günlüğe (`<app_data>/errors.log`)
installErrorLog()
installUiBeat()
window.__theme = (theme) => applyTokens(deriveTheme(theme))

// Aynı sayfa üç rolde: ana panel, terminal penceresi (`#term=<etiket>`) ya da arkadaşla sohbet (`#chat=name#tag`).
const isTerm = location.hash.startsWith('#term=')
const isChat = location.hash.startsWith('#chat=')
// Terminal ve sohbet pencereleri saydamdır (zemini kendileri boyar).
if (isTerm || isChat) document.documentElement.classList.add('term-window')
// Her pencere yalnızca kendi kökünü yükler: terminal penceresi ana panelin kodunu (three.js, paneller,
// sayfalar) indirip ayrıştırmaz. Yeni pencere açılışını en çok bu yavaşlatıyordu.
const root = isTerm
  ? import('./term/TermApp.svelte')
  : isChat
    ? import('./chat/ChatApp.svelte')
    : import('./App.svelte')
void root.then(({ default: Root }) => mount(Root, { target: document.getElementById('app')! }))
