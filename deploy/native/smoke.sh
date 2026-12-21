#!/usr/bin/env bash
# Run on the origin host with the private runtime environment exported.
set -euo pipefail
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {randomBytes} from 'node:crypto'
import {request as http} from 'node:http'
import {request as https} from 'node:https'
import {setTimeout as delay} from 'node:timers/promises'
const {API_ORIGIN:api,APP_ORIGIN_CANDIDATE:candidate,APP_ORIGIN_CONSOLE:staff,VALKEY_URL}=process.env
const local=api==='http://127.0.0.1:13000'
for(const origin of [candidate,staff,api]) {
  const u=new URL(origin)
  assert.equal(u.origin,origin)
  assert(local ? u.hostname==='127.0.0.1':u.protocol==='https:')
}
async function get(url,origin){
  const r=await fetch(url,{headers:origin?{origin}:{},signal:AbortSignal.timeout(10000),redirect:'error'})
  assert.equal(r.status,200,url)
  return r
}
for(const origin of [candidate,staff]){
  const home=await (await get(origin)).text()
  if(origin===candidate) assert.match(home,/<h1/)
  const login=await get(origin+'/login')
  assert.match(login.headers.get('cache-control'),/no-cache/)
  assert.match(login.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  assert.match(await login.text(),/<div id="root"><\/div>/)
  const asset=home.match(/src="(\/assets\/[^"]+\.js)"/)[1]
  assert.match((await get(origin+asset)).headers.get('cache-control'),/immutable/)
  const ready=await get(api+'/v1/ready',origin)
  assert.equal(ready.headers.get('access-control-allow-origin'),origin)
  assert.equal(ready.headers.get('access-control-allow-credentials'),'true')
  assert.match(ready.headers.get('cache-control'),/no-store/)
  assert.equal((await ready.json()).data.ready,true)
  await new Promise((resolve,reject)=>{
    const req=(local?http:https)(api+'/v1/ws'+(origin===staff?'/console':''),{headers:{origin,Connection:'Upgrade',Upgrade:'websocket','Sec-WebSocket-Key':randomBytes(16).toString('base64'),'Sec-WebSocket-Version':'13'}})
    req.once('upgrade',(r,s)=>{s.destroy();r.statusCode===101?resolve():reject(Error('WS upgrade failed'))})
    req.once('response',()=>reject(Error('Expected upgrade')))
    req.once('error',reject).setTimeout(10000,()=>req.destroy(Error('WS timeout'))).end()
  })
}
assert.match((await get(candidate+'/sw.js')).headers.get('cache-control'),/no-cache/)
assert.equal((await get(api+'/v1/health','https://preview.pages.dev')).headers.get('access-control-allow-origin'),null)
const Redis=createRequire((local?process.cwd()+'/server/api':'/opt/diu/current/api')+'/package.json')('ioredis')
const r=new Redis(VALKEY_URL,{maxRetriesPerRequest:1})
const start=Date.now()
try {
  for(let i=0;i<20;i++){
    if(await r.zcount('diu:bull:maintenance:completed',start,'+inf')) break
    await delay(1000)
  }
  assert.ok(await r.zcount('diu:bull:maintenance:completed',start,'+inf'),'no fresh completed worker jobs')
} finally {r.disconnect()}
console.log('Native smoke passed')
JS
