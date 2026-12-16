import { describe, expect, it } from 'vitest'
import { parseCurl, shellWords, toCurl } from './curl'
import { importText } from './postman'
import { auth, request, type ApiRequest, type Folder } from './types'
import { splitUrl, varNames, withParams } from './url'

describe('url', () => {
  it('splits and joins query params', () => {
    expect(splitUrl('https://x.test/a?b=1&c&d=e=f#top')).toEqual({ base: 'https://x.test/a', params: [['b', '1'], ['c', ''], ['d', 'e=f']], hash: '#top' })
    expect(withParams('https://x.test/a?old=1#h', [['q', '{{term}}'], ['', '']])).toBe('https://x.test/a?q={{term}}#h')
    expect(withParams('https://x.test/a?old=1', [])).toBe('https://x.test/a')
  })
  it('finds variables', () => {
    expect(varNames('{{base}}/u/{{ id }}?t={{base}}')).toEqual(['base', 'id'])
  })
})

describe('curl', () => {
  it('splits shell words', () => {
    expect(shellWords(`curl 'a b' "c \\"d\\"" $'e\\nf' g\\ h \\\n -X`)).toEqual(['curl', 'a b', 'c "d"', 'e\nf', 'g h', '-X'])
  })

  it('parses a browser "copy as cURL"', () => {
    const r = parseCurl(`curl 'https://api.test/v1/users?page=2' \\
  -H 'accept: application/json' \\
  -H 'authorization: Bearer abc' \\
  --data-raw '{"name":"kaan"}' \\
  --compressed`)
    expect(r.method).toBe('POST')
    expect(r.url).toBe('https://api.test/v1/users?page=2')
    expect(r.headers.map((h) => [h.key, h.value])).toEqual([['accept', 'application/json'], ['authorization', 'Bearer abc']])
    expect(r.body.mode).toBe('json')
    expect(JSON.parse(r.body.raw)).toEqual({ name: 'kaan' })
    expect(r.name).toBe('post v1/users')
  })

  it('handles forms, basic auth, -G and combined flags', () => {
    const f = parseCurl(`curl -sSL -XPUT -u kaan:pw -F name=x -F file=@a.png -H 'Content-Type: multipart/form-data' x.test/up`)
    expect(f.method).toBe('PUT')
    expect(f.auth).toMatchObject({ type: 'basic', username: 'kaan', password: 'pw' })
    expect(f.body.mode).toBe('form')
    expect(f.body.form.map((k) => [k.key, k.value])).toEqual([['name', 'x']])
    expect(f.headers).toEqual([])
    expect(f.notes?.[0]).toContain('file')

    const g = parseCurl(`curl -G https://x.test/s -d q=hello -d n=1`)
    expect(g.method).toBe('GET')
    expect(g.url).toBe('https://x.test/s?q=hello&n=1')

    const u = parseCurl(`curl https://x.test/login -d 'user=kaan&pass=a%20b'`)
    expect(u.body.mode).toBe('urlencoded')
    expect(u.body.form.map((k) => [k.key, k.value])).toEqual([['user', 'kaan'], ['pass', 'a b']])
    expect(() => parseCurl('curl -X POST')).toThrow()
  })

  it('round-trips through toCurl', () => {
    const r = request({
      method: 'POST',
      url: '{{base}}/items',
      headers: [{ id: '1', key: 'X-It', value: "it's", enabled: true }],
      body: { mode: 'json', raw: '{"a":1}', form: [] },
    })
    const c = toCurl(r, { ...auth('bearer'), token: '{{token}}' })
    expect(c).toContain(`-H 'X-It: it'\\''s'`)
    const back = parseCurl(c)
    expect(back.method).toBe('POST')
    expect(back.url).toBe('{{base}}/items')
    expect(back.headers.find((h) => h.key === 'Authorization')?.value).toBe('Bearer {{token}}')
    expect(back.body.raw.replace(/\s/g, '')).toBe('{"a":1}')
  })
})

describe('postman import', () => {
  const coll = {
    info: { name: 'Shop API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] },
    variable: [{ key: 'base', value: 'https://shop.test' }],
    item: [
      {
        name: 'Users',
        item: [
          {
            name: 'List users',
            request: {
              method: 'GET',
              header: [{ key: 'Accept', value: 'application/json' }, { key: 'X-Off', value: '1', disabled: true }],
              url: { raw: '{{base}}/users?page=1&debug=1', host: ['{{base}}'], path: ['users'], query: [{ key: 'page', value: '1' }, { key: 'debug', value: '1', disabled: true }] },
            },
            event: [{ listen: 'test', script: { exec: ['pm.test("ok")'] } }],
          },
          {
            name: 'Create user',
            request: {
              method: 'POST',
              auth: { type: 'noauth' },
              url: '{{base}}/users/:id',
              body: { mode: 'raw', raw: '{"a":1}', options: { raw: { language: 'json' } } },
            },
          },
        ],
      },
      {
        name: 'Upload',
        request: {
          method: 'POST',
          url: { host: ['shop', 'test'], path: ['up'], protocol: 'https' },
          body: { mode: 'formdata', formdata: [{ key: 'title', value: 'x', type: 'text' }, { key: 'f', src: '/a.png', type: 'file' }] },
          auth: { type: 'apikey', apikey: [{ key: 'key', value: 'X-Key' }, { key: 'value', value: 'k1' }, { key: 'in', value: 'header' }] },
        },
      },
      { name: 'GQL', request: { method: 'POST', url: 'https://g.test', body: { mode: 'graphql', graphql: { query: '{ me { id } }', variables: '{"a":1}' } } } },
    ],
  }

  it('converts a v2.1 collection', () => {
    const out = importText(JSON.stringify(coll))
    expect(out.collections).toHaveLength(1)
    const c = out.collections[0]
    expect(c.name).toBe('Shop API')
    expect(c.auth).toMatchObject({ type: 'bearer', token: '{{token}}' })
    expect(c.vars.map((v) => [v.key, v.value])).toEqual([['base', 'https://shop.test']])
    const users = c.items[0] as Folder
    expect(users.kind).toBe('folder')
    const list = users.items[0] as ApiRequest
    expect(list.url).toBe('{{base}}/users?page=1')
    expect(list.offParams.map((p) => [p.key, p.enabled])).toEqual([['debug', false]])
    expect(list.headers.map((h) => [h.key, h.enabled])).toEqual([['Accept', true], ['X-Off', false]])
    expect(list.auth.type).toBe('inherit')
    expect(list.notes?.[0]).toContain('script')
    const create = users.items[1] as ApiRequest
    expect(create.auth.type).toBe('none')
    expect(create.body).toMatchObject({ mode: 'json', raw: '{"a":1}' })
    expect(create.notes?.[0]).toContain(':id')
    const up = c.items[1] as ApiRequest
    expect(up.url).toBe('https://shop.test/up')
    expect(up.auth).toMatchObject({ type: 'apikey', key: 'X-Key', value: 'k1', place: 'header' })
    expect(up.body.form.map((f) => f.key)).toEqual(['title'])
    const gql = c.items[2] as ApiRequest
    expect(JSON.parse(gql.body.raw)).toEqual({ query: '{ me { id } }', variables: { a: 1 } })
    expect(out.warnings.length).toBeGreaterThanOrEqual(3)
  })

  it('converts environments with secrets', () => {
    const out = importText(JSON.stringify({
      name: 'prod',
      _postman_variable_scope: 'environment',
      values: [{ key: 'base', value: 'https://p.test', enabled: true }, { key: 'token', value: 't', type: 'secret', enabled: true }, { key: 'old', value: '1', enabled: false }],
    }))
    expect(out.environments[0].name).toBe('prod')
    expect(out.environments[0].vars.map((v) => [v.key, v.secret, v.enabled])).toEqual([['base', false, true], ['token', true, true], ['old', false, false]])
  })

  it('accepts curl and rejects junk', () => {
    expect(importText('curl https://a.test\ncurl -X DELETE https://b.test/1').requests.map((r) => r.method)).toEqual(['GET', 'DELETE'])
    expect(() => importText('hello')).toThrow()
    expect(() => importText('{"a":1}')).toThrow()
  })
})
