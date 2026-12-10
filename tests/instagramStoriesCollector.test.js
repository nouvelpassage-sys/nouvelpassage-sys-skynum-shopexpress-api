import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import jpeg from 'jpeg-js';
import {NightContentQueue} from '../src/productAssistant/nightContentQueue.js';
import {InstagramStoriesClient,InstagramStoriesCollector,createStoryPriceReader,readInstagramConfig} from '../src/productAssistant/instagramStoriesCollector.js';
const pixels=Buffer.alloc(64*64*4);for(let y=0;y<64;y++)for(let x=0;x<64;x++){const i=(y*64+x)*4;pixels[i]=x*4;pixels[i+1]=y*4;pixels[i+2]=(x+y)*2;pixels[i+3]=255;}
const bytes=jpeg.encode({width:64,height:64,data:pixels},80).data;
const row={id:'18138088858759316',media_type:'IMAGE',media_url:'https://scontent.cdninstagram.com/a.jpg',permalink:'https://www.instagram.com/stories/nouvel.amour.kyiv/4049076551201117709',timestamp:'2026-12-11T08:00:00Z'};
test('feature is off unless explicitly enabled; enabled requires credential',()=>{assert.equal(readInstagramConfig({}),null);assert.throws(()=>readInstagramConfig({INSTAGRAM_STORIES_ENABLED:'true'}));});
test('Graph pagination stays on fixed account; media never receives token and rejects redirects/private URLs',async()=>{
 let calls=0;
 const client=new InstagramStoriesClient({accessToken:'secret',fetchImpl:async(url,options)=>{calls++;assert.equal(url.hostname,'graph.facebook.com');assert.match(url.pathname,/17841459096366205\/stories/);assert.equal(url.searchParams.has('access_token'),false);assert.equal(options.redirect,'error');return Response.json(calls===1?{data:[row],paging:{next:'https://evil.example',cursors:{after:'next'}}}:{data:[]});}});
 assert.equal((await client.list()).length,1);assert.equal(calls,2);
 for(const url of ['http://127.0.0.1/a','https://evil.example/a','https://cdninstagram.com.evil.example/a','https://user@cdninstagram.com/a'])await assert.rejects(client.download(url));
 const download=new InstagramStoriesClient({accessToken:'secret',fetchImpl:async(_,o)=>{assert.equal(o.headers,undefined);return new Response(bytes);}});assert.deepEqual(await download.download(row.media_url),bytes);
});
test('price review refuses unavailable offers, ambiguity, unknown currency and bare numbers',async()=>{
 const good={singleProduct:true,currentOffer:true,priceReadable:true,priceText:'1865 ₴',currency:'UAH'};
 for(const patch of [{},{currentOffer:false},{priceText:'1865 грн 2000 грн'},{priceText:'1865'},{currency:'USD'},{singleProduct:false}]){
  const reader=createStoryPriceReader({apiKey:'test',model:'test',fetchImpl:async()=>Response.json({output_text:JSON.stringify({...good,...patch})})});assert.equal((await reader(bytes)).priceVerified,Object.keys(patch).length===0);
 }
});
test('restart, seven-hour cadence, published identity, expired and video stories do not spend again',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ig-collect-'));let clock=new Date('2026-12-11T09:00:00Z'),reads=0,paid=0;
 try{
  const queue=new NightContentQueue({dataDir:dir,chatId:'-123'}),client={list:async()=>{reads++;return [row,{...row,id:'18138088858759317',media_type:'VIDEO'},{...row,id:'18138088858759318',timestamp:'2026-12-09T08:00:00Z'}]},download:async()=>bytes};
  const options={queue,client,readPrice:async()=>{paid++;return {priceText:'1865 ₴',priceVerified:true}},reconcile:async()=>({status:'absent'}),now:()=>clock};
  await new InstagramStoriesCollector(options).tick();assert.equal(paid,1);
  assert.equal(Object.values((await queue.read()).jobs)[0].price,1865);
  await new InstagramStoriesCollector(options).tick();assert.equal(reads,1);
  clock=new Date('2026-12-11T16:00:00Z');await new InstagramStoriesCollector(options).tick();assert.equal(reads,2);assert.equal(paid,1);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('uncertain paid request and API failures are persisted without stopping Telegram or repeat spending',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ig-fail-'));let clock=new Date('2026-12-11T09:00:00Z'),paid=0;
 try{
  const queue=new NightContentQueue({dataDir:dir,chatId:'-123'});
  const options={queue,client:{list:async()=>[row],download:async()=>bytes},readPrice:async()=>{paid++;throw Error('timeout')},reconcile:async()=>({status:'absent'}),now:()=>clock};
  await new InstagramStoriesCollector(options).tick();clock=new Date('2026-12-11T16:00:00Z');await new InstagramStoriesCollector(options).tick();assert.equal(paid,1);assert.equal((await queue.read()).instagram.items[row.id].status,'needs-review');
  clock=new Date('2026-12-11T23:00:00Z');await new InstagramStoriesCollector({...options,client:{list:async()=>{throw Error('expired token')}}}).tick();assert.equal((await queue.read()).instagram.status,'read-failed');
 }finally{await rm(dir,{recursive:true,force:true});}
});
