import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
test('Marketing is reachable from both phone dock and desktop sidebar, with on-entry fetch',async()=>{
 const js=await readFile(new URL('../public/app.js',import.meta.url),'utf8')
 const css=await readFile(new URL('../public/app.css',import.meta.url),'utf8')
 assert.match(js,/const PHONE_TABS = \[[^\]]*"Marketing"[^\]]*\]/)
 assert.match(js,/if \(state\.phoneTab === "Marketing"\) return renderPanel\(\)/)
 assert.match(js,/tab === "Marketing" \? "Marketing" : "Home"/)
 assert.match(js,/if \(tab === "Marketing"\) await loadMarketingReview\(\)/)
 assert.match(js,/if \(item\.id === "Marketing"\) \{ await loadMarketingReview\(\); return; \}/)
 assert.match(js,/async function loadMarketingReview\(\)[\s\S]*?api\("\/api\/marketing-review"\)/)
 assert.match(css,/\.dock\s*\{[\s\S]*?repeat\(6,\s*minmax\(0,\s*1fr\)\)/)
})

