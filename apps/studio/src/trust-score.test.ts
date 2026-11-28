import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseTrustResponse, fetchTrustReport, fetchReadyTrustReport, watchTrustExplanations, resolveTrustInput } from './trust-score.ts';

import { displayResponse } from './trust-display.fixture.ts';
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});

describe('assessment display contract',()=>{
  it('copies only allowed display fields at every level',()=>{
    const payload=displayResponse();
    for (const item of [payload,payload.report,payload.report.subject,payload.report.summary,payload.report.presentation,
      payload.report.presentation.score_display,...payload.report.presentation.passed,...payload.report.presentation.failed,...payload.report.presentation.tips]) {
      Object.assign(item,{internal_metadata:'PRIVATE_SENTINEL'});
    }
    expect(JSON.stringify(parseTrustResponse(payload))).not.toContain('PRIVATE_SENTINEL');
    expect(parseTrustResponse(payload).presentation.score_display).toEqual(displayResponse().report.presentation.score_display);
  });
  it('rejects missing displays, invalid counts, unsafe colors and invalid export references',()=>{
    for (const mutate of [
      (p:ReturnType<typeof displayResponse>)=>{p.report.summary.failed_rules=-1;},
      (p:ReturnType<typeof displayResponse>)=>{p.report.export_id='../invalid';},
      (p:ReturnType<typeof displayResponse>)=>{p.report.presentation.score_display.color='url(example)';},
      (p:ReturnType<typeof displayResponse>)=>{p.report.presentation.score_display.ratio=NaN;},
    ]) {const payload=displayResponse();mutate(payload);expect(()=>parseTrustResponse(payload)).toThrow();}
    expect(()=>parseTrustResponse({schema_version:'2.0',report:{}})).toThrow();
  });
  it('preserves V2-sized outcomes, server-provided display values and effective tip gains', () => {
    const payload = displayResponse();
    payload.report.summary = {failed_rules:8, passed_rules:40, skipped_rules:4, unknown_rules:50};
    payload.report.presentation.score_display = {score:62.5, maximum:100, ratio:0.625, rating:'Good', color:'#ffd166'};
    payload.report.presentation.tips[0].estimated_gain = 1;
    payload.report.presentation.tips_gain = 1;
    const report = parseTrustResponse(payload);
    expect(Object.values(report.summary).reduce((sum, count) => sum + count, 0)).toBe(102);
    expect(report.presentation.score_display).toEqual(payload.report.presentation.score_display);
    expect(report.presentation.tips_gain).toBe(1);
    payload.report.presentation.score_display.maximum = 186;
    expect(() => parseTrustResponse(payload)).toThrow();
  });
  it('accepts one-decimal gains whose rounded total differs from rounded members', () => {
    const payload = displayResponse();
    payload.report.presentation.tips = [5,8.3,8.3,3.3,1.7].map(estimated_gain => ({text:'Example action.',estimated_gain}));
    payload.report.presentation.tips_gain = 26.7;
    expect(parseTrustResponse(payload).presentation.tips_gain).toBe(26.7);
  });
  it('rejects stale presentation versions, inconsistent gains and overflowing displays', () => {
    for (const mutate of [
      (p: ReturnType<typeof displayResponse>) => { delete (p.report.presentation as Partial<typeof p.report.presentation>).tips_version; },
      (p: ReturnType<typeof displayResponse>) => { p.report.presentation.tips_gain = 5; },
      (p: ReturnType<typeof displayResponse>) => { p.report.presentation.score_display.score = 101; },
      (p: ReturnType<typeof displayResponse>) => { p.report.presentation.score_display.maximum = 0; },
      (p: ReturnType<typeof displayResponse>) => { p.report.summary.passed_rules = 1.5; },
      (p: ReturnType<typeof displayResponse>) => { p.report.presentation.passed = Array.from({length:5}, () => ({text:'Finding.'})); },
      (p: ReturnType<typeof displayResponse>) => { p.report.presentation.tips = Array.from({length:6}, () => ({text:'Action.', estimated_gain:0})); },
    ]) { const payload = displayResponse(); mutate(payload); expect(() => parseTrustResponse(payload)).toThrow('invalid response'); }
  });
  it('retains verification-only guidance and unavailable displays without inventing points', () => {
    const payload = displayResponse();
    Object.assign(payload.report.presentation.tips[0], {estimated_gain:null});
    payload.report.presentation.tips_gain = 0;
    Object.assign(payload.report.presentation.score_display, {score:null, ratio:0, rating:null});
    payload.report.status = 'unavailable';
    expect(parseTrustResponse(payload).presentation.tips[0].estimated_gain).toBeNull();
    expect(parseTrustResponse(payload).presentation.score_display.score).toBeNull();
    payload.report.presentation.score_display.ratio = 0.6;
    expect(() => parseTrustResponse(payload)).toThrow();
  });
  it('accepts endpoint input and keeps agent assessment unavailable',()=>{
    expect(resolveTrustInput('mcp',' https://example.com/mcp ')).toEqual({status:'ready',endpoint:'https://example.com/mcp'});
    for(const endpoint of ['file:///tmp/input','https://user@example.com/mcp','https://example.com/mcp#fragment']) expect(resolveTrustInput('mcp',endpoint).status).toBe('invalid');
    expect(resolveTrustInput('agent','example.com').status).toBe('unavailable');
  });
  it('requests a display response without a local fallback',async()=>{
    const mock=vi.fn().mockResolvedValue(new Response(JSON.stringify(displayResponse()),{status:200}));vi.stubGlobal('fetch',mock);
    expect((await fetchTrustReport('https://example.com/mcp',new AbortController().signal)).export_id).toBe('synthetic-export-reference');
    mock.mockResolvedValue(new Response(JSON.stringify({error:'Service unavailable.'}),{status:503}));
    await expect(fetchTrustReport('https://example.com/mcp',new AbortController().signal)).rejects.toThrow('Service unavailable.');
  });
});

describe('progressive assessment updates',()=>{
  it('requests scores first only when the caller opts in',async()=>{
    const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify(displayResponse())));vi.stubGlobal('fetch',fetcher);
    await fetchTrustReport('https://example.com/mcp',new AbortController().signal,true);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({type:'mcp',identifier:'https://example.com/mcp',defer_explanations:true});
  });
  it('polls explanations by reference and updates only after they finish',async()=>{
    vi.useFakeTimers();
    const payload=(state:string)=>{const data=displayResponse();return {...data,report:{...data.report,explanations_status:state}};};
    const initial=parseTrustResponse(payload('pending')), update=vi.fn();
    const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(payload('pending')))).mockResolvedValueOnce(new Response(JSON.stringify(payload('complete'))));vi.stubGlobal('fetch',fetcher);
    const watching=watchTrustExplanations(initial,new AbortController().signal,update);
    await vi.advanceTimersByTimeAsync(1000);expect(update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);await watching;
    expect(update).toHaveBeenCalledTimes(1);expect(update.mock.calls[0][0].explanations_status).toBe('complete');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({export_id:initial.export_id});
  });
  it('cancels polling before requesting another assessment or updating stale results',async()=>{
    vi.useFakeTimers();const data=displayResponse();const initial=parseTrustResponse({...data,report:{...data.report,explanations_status:'pending'}});
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);const controller=new AbortController(),update=vi.fn();
    const watching=watchTrustExplanations(initial,controller.signal,update);controller.abort(new Error('Changed endpoint'));
    await expect(watching).rejects.toThrow('Changed endpoint');await vi.advanceTimersByTimeAsync(2000);
    expect(fetcher).not.toHaveBeenCalled();expect(update).not.toHaveBeenCalled();
  });
  it('rejects updates that change the assessed scores',async()=>{
    vi.useFakeTimers();const data=displayResponse();const initial=parseTrustResponse({...data,report:{...data.report,explanations_status:'pending'}});
    const changed=displayResponse();changed.report.presentation.score_display.score=61;changed.report.presentation.score_display.ratio=.61;
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({...changed,report:{...changed.report,explanations_status:'complete'}}))));
    const watching=watchTrustExplanations(initial,new AbortController().signal,()=>{});
    const rejected=expect(watching).rejects.toThrow('retained assessment changed');await vi.advanceTimersByTimeAsync(1000);await rejected;
  });
});

describe('prepared assessment results', () => {
  function response(status: 'pending' | 'complete' | 'unavailable') {
    const data = displayResponse();
    const score = {...data.report.presentation.score_display, rating:'Good'};
    const mode = () => ({score_display:score, dimensions:Object.fromEntries(['connection','interaction','security'].map(d => [d, {
      score_display:score, positive_reasons:status === 'complete' ? ['The server responded.'] : [], negative_reasons:[],
      tips:[], dynamic_status:'partial', blocked:false, guidance_status:status === 'complete' ? 'available' : status,
    }]))});
    return {...data, report:{...data.report, explanations_status:status, v23:{version:'2.3', modes:{static:mode(), combined:mode()}}}};
  }
  it('holds results until cards are ready, then returns the original scores and prepared prose', async () => {
    vi.useFakeTimers();
    const fetcher=vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(response('pending'))))
      .mockResolvedValueOnce(new Response(JSON.stringify(response('pending'))))
      .mockResolvedValueOnce(new Response(JSON.stringify(response('complete'))));
    vi.stubGlobal('fetch',fetcher);
    const preparing=vi.fn(), ready=vi.fn();
    const result=fetchReadyTrustReport('https://example.com/mcp',new AbortController().signal,preparing).then(data=>{ready(data);return data;});
    await vi.advanceTimersByTimeAsync(1000);
    expect(preparing).toHaveBeenCalledTimes(1);expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    const report=await result;
    expect(report.v23!.modes.static.dimensions.connection.positive_reasons).toEqual(['The server responded.']);
    expect(report.presentation.score_display).toEqual(response('pending').report.presentation.score_display);
    expect(fetcher.mock.calls.filter(([, init])=>JSON.parse(init.body).identifier)).toHaveLength(1);
  });
  it('returns already prepared results without polling', async () => {
    const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify(response('complete'))));vi.stubGlobal('fetch',fetcher);
    const preparing=vi.fn();
    expect((await fetchReadyTrustReport('https://example.com/mcp',new AbortController().signal,preparing)).explanations_status).toBe('complete');
    expect(preparing).not.toHaveBeenCalled();expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(['provider failure','poll failure','timeout'])('preserves scores and finishes without pending cards on %s', async failure => {
    vi.useFakeTimers();
    const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(response('pending'))));
    if (failure === 'provider failure') fetcher.mockResolvedValue(new Response(JSON.stringify(response('unavailable'))));
    else if (failure === 'poll failure') fetcher.mockResolvedValue(new Response('{}',{status:503}));
    else fetcher.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});
    }));
    vi.stubGlobal('fetch',fetcher);
    const result=fetchReadyTrustReport('https://example.com/mcp',new AbortController().signal,()=>{});
    await vi.advanceTimersByTimeAsync(failure === 'timeout' ? 75001 : 1000);
    const report=await result;
    expect(report.explanations_status).toBe('unavailable');
    expect(report.presentation.score_display).toEqual(response('pending').report.presentation.score_display);
    expect(Object.values(report.v23!.modes).every(m=>Object.values(m.dimensions).every(d=>d.guidance_status!=='pending'))).toBe(true);
  });
  it('cancels the preparation when the user changes the endpoint', async () => {
    vi.useFakeTimers();vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify(response('pending')))));
    const controller=new AbortController();
    const result=fetchReadyTrustReport('https://example.com/mcp',controller.signal,()=>{});
    const rejected=expect(result).rejects.toThrow('Changed endpoint');
    await vi.advanceTimersByTimeAsync(0);controller.abort(new Error('Changed endpoint'));await rejected;
  });
});
