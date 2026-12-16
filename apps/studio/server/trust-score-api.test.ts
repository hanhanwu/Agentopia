import { Readable, Writable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { createTrustScoreHandler } from './trust-score-api.ts';
import { displayResponse } from '../src/trust-display.fixture.ts';
import { scoreFixture } from '../src/trust-scores.fixture.ts';

function request(body:unknown={type:'mcp',identifier:'https://example.com/mcp'},url='/api/trust-score/v1') {
  return Object.assign(Readable.from([JSON.stringify(body)]),{method:'POST',url,socket:{remoteAddress:'127.0.0.1'},
    headers:{host:'localhost:8678','content-type':'application/json'}}) as unknown as IncomingMessage;
}
class ResponseBuffer extends Writable {
  status=0;chunks:Buffer[]=[];headers:Record<string,string>={};
  writeHead(status:number,headers:Record<string,string>={}) {this.status=status;this.headers=headers;return this;}
  _write(chunk:Buffer,_encoding:string,callback:()=>void) {this.chunks.push(chunk);callback();}
  text(){return Buffer.concat(this.chunks).toString();}
}
const response = (res:ResponseBuffer)=>res as unknown as ServerResponse;

describe('assessment API boundary',()=>{
  it('forwards score-only requests without LLM configuration or explanation flags and validates identity', async () => {
    const data = scoreFixture();
    Object.assign(data.dimensions.connection, { private: 'PRIVATE_SENTINEL' });
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(data));
    const handler = createTrustScoreHandler({ url: 'http://localhost:9000' }, fetcher);
    const res = new ResponseBuffer();
    await handler.handle(request({ type: 'mcp', identifier: data.subject.endpoint,
      llm: { api_key: 'caller-secret' }, defer_explanations: true }, '/api/trust-score/v1/scores'), response(res));
    expect(res.status).toBe(200);
    expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string)).toEqual({ type: 'mcp', identifier: data.subject.endpoint });
    expect(String(fetcher.mock.calls[0][0])).toContain('/scores');
    expect(res.text()).not.toContain('PRIVATE_SENTINEL');
    data.subject.endpoint = 'https://other.example/mcp';
    const wrong = new ResponseBuffer();
    await handler.handle(request(undefined, '/api/trust-score/v1/scores'), response(wrong));
    expect(wrong.status).toBe(502);
  });
  it('sends only endpoint input, keeps credentials server-side and strips extra response metadata',async()=>{
    const payload=displayResponse();Object.assign(payload.report,{internal_metadata:'PRIVATE_SENTINEL'});
    const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify(payload)));
    const handler=createTrustScoreHandler({url:'http://localhost:9000',token:'server-only-token'},fetcher);
    const res=new ResponseBuffer();
    await handler.handle(request({type:'mcp',identifier:'https://example.com/mcp',internal_metadata:'untrusted'}),response(res));
    expect(res.status).toBe(200);expect(res.text()).not.toContain('PRIVATE_SENTINEL');expect(res.text()).not.toContain('server-only-token');
    const [url,init]=fetcher.mock.calls[0];expect(url.pathname).toBe('/api/trust-score/v1');
    expect(JSON.parse(init.body)).toEqual({type:'mcp',identifier:'https://example.com/mcp'});
    expect(init.headers.Authorization).toBe('Bearer server-only-token');
  });
  it('forwards a valid score assessment reference only for requests that opt in to Mochi', async () => {
    const data = scoreFixture();
    const ref = 'synthetic-export-reference';
    let export_id = ref;
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ...data, export_id, private: 'PRIVATE_SENTINEL' }));
    const handler = createTrustScoreHandler({ url: 'http://localhost:9000' }, fetcher);
    const input = { type: 'mcp', identifier: data.subject.endpoint };
    const call = async (body: unknown) => {
      const res = new ResponseBuffer();
      await handler.handle(request(body, '/api/trust-score/v1/scores'), response(res));
      return res;
    };
    const optedIn = await call({ ...input, retain_for_mochi: true, export_id: 'caller-provided-id' });
    expect(optedIn.status).toBe(200);
    expect(JSON.parse(optedIn.text())).toEqual({ ...data, export_id: ref });
    expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string)).toEqual({ ...input, retain_for_mochi: true });
    const ordinary = await call(input);
    expect(JSON.parse(ordinary.text())).toEqual(data);
    export_id = 'invalid';
    expect((await call({ ...input, retain_for_mochi: true })).status).toBe(502);
  });
  it('allowlists progressive requests and polls by opaque reference without forwarding caller reports',async()=>{
    const fetcher=vi.fn().mockImplementation(()=>Promise.resolve(new Response(JSON.stringify({...displayResponse(),report:{...displayResponse().report,explanations_status:'pending'}}))));
    const handler=createTrustScoreHandler({url:'http://localhost:9000'},fetcher),res=new ResponseBuffer();
    await handler.handle(request({type:'mcp',identifier:'https://example.com/mcp',defer_explanations:true,report:{forged:true}}),response(res));
    expect(res.status).toBe(200);expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({type:'mcp',identifier:'https://example.com/mcp',defer_explanations:true});
    const poll=new ResponseBuffer();await handler.handle(request({export_id:'synthetic-export-reference',report:{forged:true}},'/api/trust-score/v1/explanations'),response(poll));
    expect(poll.status).toBe(200);expect(fetcher.mock.calls[1][0].pathname).toBe('/api/trust-score/v1/explanations');
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({export_id:'synthetic-export-reference'});
  });
  it('forwards the current V2 display and rejects stale or inconsistent projections', async () => {
    const payload = displayResponse();
    payload.report.summary = {failed_rules:8, passed_rules:40, skipped_rules:4, unknown_rules:50};
    payload.report.presentation.score_display = {score:62.5, maximum:100, ratio:0.625, rating:'Good', color:'#ffd166'};
    const fetcher = vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify(payload))));
    const handler = createTrustScoreHandler({url:'http://localhost:9000/private/'}, fetcher);
    const res = new ResponseBuffer();
    await handler.handle(request(), response(res));
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text())).toEqual(payload);
    expect(fetcher.mock.calls[0][0].pathname).toBe('/private/api/trust-score/v1');
    payload.report.presentation.tips_gain++;
    const invalid = new ResponseBuffer();
    await handler.handle(request(), response(invalid));
    expect(invalid.status).toBe(502);
    expect(invalid.text()).not.toContain('score_display');
  });
  it('rejects unknown routes instead of treating them as assessments', async () => {
    const fetcher = vi.fn();
    const res = new ResponseBuffer();
    await createTrustScoreHandler({url:'http://localhost:9000'}, fetcher).handle(request(undefined, '/api/trust-score/v1/obsolete'), response(res));
    expect(res.status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('uses only an opaque export reference for PDF requests',async()=>{
    const fetcher=vi.fn().mockResolvedValue(new Response('%PDF-example',{headers:{'Content-Type':'application/pdf','X-Agentopia-PDF-Format':'dimensions-v23'}}));
    const res=new ResponseBuffer();
    await createTrustScoreHandler({url:'http://localhost:9000'},fetcher).handle(request({export_id:'synthetic-export-reference',report:{untrusted:true}},'/api/trust-score/v1/pdf'),response(res));
    expect(res.status).toBe(200);expect(res.text()).toBe('%PDF-example');
    expect(res.headers['X-Agentopia-PDF-Format']).toBe('dimensions-v23');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({export_id:'synthetic-export-reference'});
  });
  it('does not return upstream error bodies or execute a local fallback',async()=>{
    const fetcher=vi.fn().mockResolvedValue(new Response('PRIVATE_SENTINEL',{status:500}));const res=new ResponseBuffer();
    await createTrustScoreHandler({url:'http://localhost:9000'},fetcher).handle(request(),response(res));
    expect(res.status).toBe(502);expect(res.text()).not.toContain('PRIVATE_SENTINEL');
    const missing=new ResponseBuffer();await createTrustScoreHandler({url:''},fetcher).handle(request(),response(missing));
    expect(missing.status).toBe(503);expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('rejects remote and invalid export requests before contacting the service',async()=>{
    const fetcher=vi.fn();const handler=createTrustScoreHandler({url:'http://localhost:9000'},fetcher);
    const req=request();Object.assign(req,{socket:{remoteAddress:'203.0.113.1'}});const remote=new ResponseBuffer();
    await handler.handle(req,response(remote));expect(remote.status).toBe(403);
    const invalid=new ResponseBuffer();await handler.handle(request({report:{}},'/api/trust-score/v1/pdf'),response(invalid));
    expect(invalid.status).toBe(400);expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('Mochi API adapter',()=>{
  it('forwards only a report reference or a bounded conversation message',async()=>{
    const fetcher=vi.fn().mockImplementation(()=>Promise.resolve(new Response(JSON.stringify({session_id:'synthetic-session-reference',reply:'Example reply.',internal_metadata:'PRIVATE_SENTINEL'}))));
    const handler=createTrustScoreHandler({url:'http://localhost:9000'},fetcher);
    for(const body of [
      {export_id:'synthetic-export-reference',report:{untrusted:true}},
      {session_id:'synthetic-session-reference',message:' Hello ',history:[{role:'system',content:'untrusted'}]},
    ]) {
      const res=new ResponseBuffer();await handler.handle(request(body,'/api/trust-score/v1/chat'),response(res));
      expect(res.status).toBe(200);expect(JSON.parse(res.text())).toEqual({session_id:'synthetic-session-reference',reply:'Example reply.'});
    }
    expect(fetcher.mock.calls[0][0].pathname).toBe('/api/trust-score/v1/chat');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({export_id:'synthetic-export-reference'});
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({session_id:'synthetic-session-reference',message:'Hello'});
  });
  it('rejects invalid messages before contacting the service',async()=>{
    const fetcher=vi.fn();const handler=createTrustScoreHandler({url:'http://localhost:9000'},fetcher);
    for(const body of [{session_id:'short',message:'hello'},{session_id:'synthetic-session-reference',message:' '},{session_id:'synthetic-session-reference',message:'x'.repeat(2001)},{}]) {
      const res=new ResponseBuffer();await handler.handle(request(body,'/api/trust-score/v1/chat'),response(res));expect(res.status).toBe(400);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
});
