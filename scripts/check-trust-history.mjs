import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
const score=value=>({score:value,ratio:value/100,maximum:100,rating:'Good',color:'#ffd166'});
const mode=(overall,values,dynamic_status)=>({score_display:score(overall),dimensions:Object.fromEntries(['connection','interaction','security'].map((key,i)=>[key,{score_display:score(values[i]),positive_reasons:[],negative_reasons:[],tips:[],blocked:false,dynamic_status}]))});
const measured=(value,month)=>({score:value,source:'measured',origin:'measured',source_month:month,observed_at:`${month}-02T00:00:00Z`});
const points=[42,55,51,66,68,73.3].map((value,i)=>{const month=`2026-${String(i+7).padStart(2,'0')}`;return {month,static:measured(value,month),combined:measured([31,43,63,54,81,71.8][i],month)};});
const payload={schema_version:'2.0',report:{export_id:'synthetic-history-reference',subject:{endpoint:'https://example.com/mcp'},status:'partial',
  summary:{passed_rules:2,failed_rules:1,skipped_rules:0,unknown_rules:0},presentation:{score_display:score(73.3),tips_version:'1.0',tips_gain:0,passed:[],failed:[],tips:[],passed_empty:'',failed_empty:'',tips_empty:''},
  v23:{version:'2.3',modes:{static:mode(73.3,[85,70,65],'not_selected'),combined:mode(71.8,[90,66.7,56],'partial')}},
  assessed_at:'2026-12-03T12:00:00Z',history:{version:'2.3',through:'2026-12',points}}};
const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}});let browser;
try{
  await server.listen();browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));let data=structuredClone(payload);
  await page.route('**/api/trust-score/v1',route=>route.fulfill({json:data}));
  await page.goto(server.resolvedUrls.local[0]);await page.locator('[data-open-trust]').click();await page.locator('[data-subject="mcp"]').click();
  await page.locator('.trust-input').fill('https://example.com/mcp');
  const assess=async()=>{await page.locator('.trust-submit').click();await page.locator('[data-mode="history"]').click();await page.locator('.trust-history-chart').waitFor();};
  await assess();assert.equal(await page.locator('[role="tab"]').count(),2);assert.equal(await page.locator('.trust-score-gauge,.trust-radar').count(),0);
  assert.equal(await page.locator('.trust-history-chart circle[filter]').count(),6);
  const chart=await page.locator('.trust-history-chart').boundingBox();assert(Math.abs(chart.x-830)<1&&Math.abs(chart.y-116)<1&&Math.abs(chart.width-500)<1);
  const dot=await page.locator('[data-mode="history"]').boundingBox();assert(Math.abs(dot.y+dot.height/2-824)<1);
  if(process.env.AGENTOPIA_HISTORY_REVIEW)await page.screenshot({path:process.env.AGENTOPIA_HISTORY_REVIEW});
  await page.locator('[data-mode="history"]').press('Home');assert.equal(await page.locator('.trust-score-gauge').count(),1);
  assert.equal(await page.locator('.trust-score-mode').textContent(),'Static + Dynamic');
  assert.equal(await page.locator('[data-mode="score"]').getAttribute('aria-selected'),'true');
  await page.locator('[data-mode="score"]').press('ArrowRight');assert.equal(await page.locator('[data-mode="history"]').getAttribute('aria-selected'),'true');
  await page.locator('[data-mode="history"]').press('ArrowRight');assert.equal(await page.locator('[data-mode="score"]').getAttribute('aria-selected'),'true');
  data=structuredClone(payload);data.report.history.points=[points[0],points[2],points[5]];await assess();
  const lines=await page.locator('.trust-history-line').evaluateAll(nodes=>nodes.map(e=>e.getAttribute('d')));assert(lines.every(d=>!d.includes('L')));
  data=structuredClone(payload);data.report.history.points=[points[5]];await assess();assert.equal(await page.locator('.trust-history-chart circle[filter]').count(),1);
  data=structuredClone(payload);data.report.history.points[0].combined={score:70,source:'estimated',origin:'estimated',source_month:'2026-12',observed_at:null,basis:'combined'};
  await assess();assert((await page.locator('.trust-history-chart g[aria-label]').first().getAttribute('aria-label')).includes('Estimated'));
  data=structuredClone(payload);for(const d of Object.values(data.report.v23.modes.combined.dimensions))d.dynamic_status='static_only';
  for(const point of data.report.history.points)point.combined={...point.static,source:'static',basis:'static'};
  await assess();assert.equal(await page.locator('[role="tab"]').count(),2);
  assert(await page.locator('.trust-history-line').evaluateAll(nodes=>nodes.every(n=>n.getAttribute('stroke')==='#61c7ff')));
  assert.equal(await page.locator('.trust-history-chart text').filter({hasText:/Static|Dynamic/}).count(),0);
  await page.locator('[data-mode="score"]').click();assert.equal(await page.locator('.trust-score-mode').textContent(),'Static');
  // A score is selected by evidence, even when its measured result is zero.
  data=structuredClone(payload);for(const d of Object.values(data.report.v23.modes.combined.dimensions))d.score_display=score(0);
  data.report.v23.modes.combined.score_display=score(0);
  await page.locator('.trust-submit').click();await page.locator('.trust-score-gauge').waitFor();
  assert.equal(await page.locator('.trust-score-mode').textContent(),'Static + Dynamic');
  assert.equal(await page.locator('.trust-liquid').getAttribute('visibility'),'hidden');
  assert.equal(await page.getByText('History unavailable',{exact:true}).count(),0);assert.deepEqual(errors,[]);
  console.log('Desktop1440x900: chart geometry, navigation, missing months, provenance and static-only history passed.');
}finally{await browser?.close();await server.close();}
