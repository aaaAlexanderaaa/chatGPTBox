/* eslint-env node */
import { describe, expect, it, vi } from 'vitest'
import { resolveAutomaticGeminiContract } from '../src/services/clients/gemini-web/automatic-contract.mjs'
import { discoverStructuralGeminiContract } from '../src/services/clients/gemini-web/structural-contract.mjs'

function buildStructuredConverters(shift = 0) {
  const s = (n) => (n >= 16 ? n + shift : n)
  const text = s(18),
    br = s(19),
    ul = s(20),
    empty = s(21),
    table = s(17),
    cont16 = s(16)
  return `
    var emptyC=function(){return{nodeType:${empty}}};
    var textC=function(a,b){return{nodeType:${text},text:a.getText()}};
    var codeC=function(a){return{nodeType:1,code:a.getCode(),info:a.getInfo()}};
    var execC=function(a){var t=a?"code_reference":a?"code_stdout":"code_stderr";return{nodeType:9,type:t,code:a.getCode(),language:a.getLanguage()}};
    var mathC=function(a){return{nodeType:12,mathF:_.m(a,1)}};
    var brC=function(){return{nodeType:${br}}};
    var callC=function(a,b){return a.nodeType!==${text}?emptyC():{nodeType:2,title:a,children:[]}};
    var paraC=function(a,b){return{nodeType:11,children:[]}};
    var cont16C=function(a,b){return{nodeType:7,children:[]}};
    var cont17C=function(a,b){return{nodeType:8,children:[]}};
    var cont22C=function(a,b){return{nodeType:15,children:[]}};
    var flexC=function(a,b,c){return{nodeType:${cont16},children:[]}};
    var lay3C=function(a,b,c){return{nodeType:3,children:[]}};
    var lay4C=function(a,b,c){return{nodeType:4,children:[]}};
    var lay5C=function(a,b,c){return{nodeType:5,children:[]}};
    var layDispatch=function(a,b,c){return a?_.of(a,5,_.YH)?lay5C(a,b,c):_.of(a,6,_.YH)?lay4C(a,b,c):_.of(a,7,_.YH)?lay3C(a,b,c):emptyC():emptyC()};
    var olC=function(a,b){return a?Object.assign({},{nodeType:14,DRa:1,items:a.map(x=>x)}):emptyC()};
    var ulC=function(a,b){return a?Object.assign({},{nodeType:${ul},items:a.map(x=>x)}):emptyC()};
    var tblC=function(a,b){return a?Object.assign({},{nodeType:${table},rows:a.map(x=>x)},(a==null?void 0:a.nodeType)===${text}&&{caption:a}):emptyC()};
    var defC=function(a,b){return a?{nodeType:6,entries:a.map(c=>Object.assign({},(d==null?void 0:d.nodeType)===${text}&&{defF:d},{description:[]}))}:emptyC()};
    var dispatchNode=function(a,b,c){switch(_.wf(a,_.iH)){
      case 2:return textC(a.getText(),b);
      case 4:return codeC(a.Vg());
      case 11:return tblC(a,b);
      case 12:return ulC(a,b);
      case 13:return olC(a,b);
      case 14:return paraC(a,b);
      case 15:return callC(a,b);
      case 16:return cont16C(a,b);
      case 17:return cont17C(a,b);
      case 20:return brC(a);
      case 22:return cont22C(a,b);
      case 24:return{nodeType:13};
      ${shift ? 'case 97:return Object.assign({},{nodeType:16},{APi:"x"});' : ''}
      case 35:return mathC(a);
      case 39:return execC(a);
      case 60:return _.Fv()?flexC(a,b,c):emptyC();
      case 84:return layDispatch(a,b,c);
      case 91:return defC(a,b);
      default:return emptyC();
    }};`
}

const runtimeSrc = `(function(_){var aaa=[];_.ca=function(a){return function(){return aaa[a].apply(this,arguments)}};_.da=function(a,b){return aaa[a]=b};}).call(this,this.default_BardChatUi);`

function buildApp({
  protoVar = '_.aa',
  inject = 'u',
  shift = 0,
  wrapArrow = false,
  labels = ['Stop response', 'Cancel send', 'Send message'],
  includeHistory = true,
} = {}) {
  return `(function(_){
    var bindView=function(b){_.vMap.set(b[19],b)};
    var sendChain=function(a,b,c,d){return a.Ta.sendRequest({textQuery:a.Ml.value})};
    _.svcTok=new _.Mv("ConversationService",{tb:"root",hb:()=>{_.${inject}(_.x);return _.fe(_.ee("CVUPx"),!1)?_.${inject}(_.fakeSvc):_.${inject}(_.RealSvc)}});
    _.apiTok=_.xC("ConversationApi",_.RealApi,_.fakeApi);
    _.RealApi=class{
      constructor(){this.Aa=_.${inject}(_.x);this.Ba={z:1};this.requestSource=1}
      ${
        includeHistory
          ? `Lst(a,b,c){var d=Ble(Ale(new _.Yxc,\na.pinned),a.exF);a.conversationId&&_.lg(d,6,a.conversationId);return _.gt(()=>this.Aa.fetch(bme.getInstance(d))).pipe(_.r(f=>({itF:_.Af(f,_.Vy,3,void 0).map(_.lle),nextPageToken:_.m(f,2)})))}`
          : ''
      }
    };
    ${protoVar}=_.RealApi.prototype;
    ${
      includeHistory
        ? `${protoVar}.RdM=_.ca(780);
    var readConv=function(a,b){return Object.assign({},{rwF:f,nextPageToken:_.m(a,2)})};
    ${protoVar}.RdM=_.da(780,function(a,b,c,d){var e=this.requestSource;return _.gt(()=>this.Aa.fetch(wHe.getInstance(e))).pipe(_.r(f=>{f=readConv(f,a,this.Ba.x);return f}))});`
        : ''
    }
    ${protoVar}.AtM=_.ca(777);
    ${protoVar}.AtM=_.da(777,function(a){return _.AttFn(this.mb,a)});
    _.AttFn=function(a,b){return a.Ba.pipe(_.r(d=>({request:b,botguardResponse:d.botguardResponse,botguardSalt:d.botguardSalt})))};
    _.ThinkFn=function(a,b,c){a.Teb(b)&&a.Rb.pipe(_.tt(1)).subscribe(d=>{d.length!==0&&(d=a.Zed(d,b,c))&&_.uie(a,b,d.routingVariantId)})};
    _.PrepFn=function(a,b,c){return _.Ws({oa:a.bardModeService.oa,Ca:a.bardModeService.Ca}).pipe(_.r(({oa:je,Ca:jj})=>{var yk={clientTurnId:b.clientTurnId,conversationId:"",textQuery:b.textQuery,reqPar:Ze||"",parentResponseId:"",reqMode:je==null?void 0:je.id,thinkingLevel:jj};return{request:yk}}))};
    _.RealSvc=class{
      constructor(){${
        includeHistory ? `this.Po=_.${inject}(_.apiTok);` : ''
      }this.Pb=_.${inject}(_.mF);this.Ve=this.store.select(_.sel);this.hasRows=this.Ve.pipe(_.r(h=>!!fn(h.rwF)))}
      sendRequest(a,b){var c=Object.assign({},a,{clientTurnId:a.clientTurnId});var d=void 0;this.Pb.pipe(_.yF(_.Xme),_.mt(x=>x));this.store.dispatch(c);return _.PrepFn(this,c,d)}
    };
    _.SendAct=_.UB(rK("Send Request"),_.VB());
    _.FailAct=_.UB(rK("Generate Response Failure"),_.VB());
    var emitActs=function(a,b,c,v){(0,_.SendAct)({request:c,dispF:{Nd:b,request:c}});(0,_.FailAct)({failF:Object.assign({},{error:a}),metaF:v})};
    ${buildStructuredConverters(shift)}
    _.RealInp=class{
      constructor(){
        this.Ta=_.${inject}(_.svcTok);
        this.Ml=new _.YO("",{yk:!0});this.z=this.Ml.wl.pipe(_.r(x=>x));
        this.qd=_.ie(_.he("Lz8rbb"),!1);
        this.Lb=this.Kla.oa;
        this.Ke=_.Y(()=>0);
        this.BWe=_.Y(()=>({featureMode:this.Ke()}));
        this.B6=_.Q(!1);
        this.DQ=this.Ca.Aa?_.Z(this.Ca.Ca.pipe(_.Wv(S=>S.Ia)),{initialValue:!1}):_.Q(!1).asReadonly();
        this.Gv=_.Y(()=>this.Toe()||this.Bxf()||this.B6());
        this.ufa=_.Y(()=>!1);
        this.lbl=_.Y(()=>${wrapArrow ? '\n' : ''}this.ufa()?${JSON.stringify(
    labels[0],
  )}:this.B6()?${JSON.stringify(labels[1])}:${JSON.stringify(labels[2])});
        this.KIc=_.Y(()=>this.To().some(S=>!(S==null?0:S.Wi)));
        this.Aue=_.Y(()=>this.XNc()||this.ifa().size>0||this.lDa());
      }
      SubM(a,b,c,d){if(a)return;else if(!this.DQ())if(this.B6())return;else{var x=this.Ml.value;if(this.Ga.Ha(_.op)&&!this.Lb&&a&&this.Df()){}sendChain(this,b,c,d)}}
    };
    _.RealInp.Xa=_.Bw({type:_.RealInp,Sa:[["input-area-v2"]],inputs:{Toe:[1,"disableInput"]}});
  }).call(this,this.default_BardChatUi);`
}

describe('Gemini structural contract discovery', () => {
  const version = 'boq-gemini-web-uiserver.BardChatUi.en.syntheticCore.2018.O'
  const coreUrls = [
    `https://gemini.gstatic.com/_/mss/boq-gemini-web-uiserver/_/js/k=${version}/d=1/excm=_b/m=_b?wli=BardChatUi.abc.mediaIntentWasm.O%3A%3B`,
    `https://gemini.gstatic.com/_/mss/boq-gemini-web-uiserver/_/js/k=${version}/d=1/exm=_b/excm=_b/m=vLefie?wli=BardChatUi.abc.mediaIntentWasm.O%3A%3B`,
  ]

  it('discovers symbols, history, and shifted nodeTypes from core compilation units', async () => {
    const appSrc = buildApp()
    const resolved = await resolveAutomaticGeminiContract(
      { ok: true, version, sourceUrls: coreUrls, scope: 'core' },
      {
        contracts: [{ modelDescription: '4 Neon', thinkingLevel: 'THINKING_LEVEL_EXTENDED' }],
        fetch: vi.fn(async (url) => new Response(url.includes('/m=_b?') ? runtimeSrc : appSrc)),
      },
    )
    expect(resolved).toMatchObject({
      version,
      viewMap: 'vMap',
      inputClass: 'RealInp',
      serviceClass: 'RealSvc',
      prepareFunction: 'PrepFn',
      attestationFunction: 'AttFn',
      thinkingSetter: 'ThinkFn',
      history: {
        apiClass: 'RealApi',
        serviceField: 'Po',
        list: 'Lst',
        read: 'RdM',
        itemsField: 'itF',
        exactFilter: 'exF',
        rowsField: 'rwF',
      },
      fields: {
        service: 'Ta',
        submit: 'SubM',
        form: 'Ml',
        generating: 'ufa',
        preparing: 'B6',
        disabled: 'Gv',
      },
      nodeTypes: {
        text: 18,
        table: 17,
        empty: 21,
      },
    })

    const shiftedApp = buildApp({ protoVar: '_.ba', inject: 'v', shift: 1, wrapArrow: true })
    const lazyUrl = `https://gemini.gstatic.com/_/mss/boq-gemini-web-uiserver/_/js/k=${version}/d=1/exm=_b,vLefie/m=extraChunk?wli=BardChatUi.abc.mediaIntentWasm.O%3A%3B`
    const shifted = await resolveAutomaticGeminiContract(
      { ok: true, version, sourceUrls: [...coreUrls, lazyUrl] },
      {
        contracts: [{ modelDescription: '4 Neon', thinkingLevel: 'THINKING_LEVEL_EXTENDED' }],
        fetch: vi.fn(
          async (url) =>
            new Response(
              url.includes('/m=_b?')
                ? runtimeSrc
                : url.includes('/m=vLefie?')
                ? shiftedApp
                : '(function(_){}).call(this,this.default_BardChatUi);',
            ),
        ),
      },
    )
    expect(shifted?.nodeTypes).toMatchObject({ text: 19, table: 18, empty: 22 })
  })

  it('supports non-English localized UI strings and optional history decoupling', async () => {
    const localizedNoHistory = buildApp({
      labels: ['停止回答', '取消发送', '发送消息'],
      includeHistory: false,
    })
    const contract = await discoverStructuralGeminiContract(
      [runtimeSrc, localizedNoHistory],
      'boq-gemini-web-uiserver.BardChatUi.zh_CN.synthetic.2018.O',
    )
    expect(contract).toMatchObject({
      inputClass: 'RealInp',
      serviceClass: 'RealSvc',
      fields: {
        generating: 'ufa',
        preparing: 'B6',
        submit: 'SubM',
      },
    })
    expect(contract.history).toBeUndefined()
  })

  it('rejects builds with missing BotGuard, dynamic code, or direct network calls in submit', async () => {
    const appSrc = buildApp()
    for (const mutated of [
      appSrc.replaceAll('botguardResponse', 'removedGuard'),
      appSrc.replace('sendChain(this,b,c,d)', 'fetch("/x");sendChain(this,b,c,d)'),
      appSrc.replace('return{request:yk}', 'eval("x");return{request:yk}'),
      appSrc.replace('a.Ta.sendRequest', 'a.Ta.otherCall'),
      appSrc.replace('thinkingLevel:jj', 'otherLevel:jj'),
      appSrc.replace('{nodeType:17,rows:', '{nodeType:18,rows:'),
      appSrc.replace('var textC=function(a,b){', 'var textC=function(a,b){eval("x");'),
    ]) {
      expect(
        await resolveAutomaticGeminiContract(
          { ok: true, version, sourceUrls: coreUrls, scope: 'core' },
          {
            contracts: [{ modelDescription: '4 Neon', thinkingLevel: 'THINKING_LEVEL_EXTENDED' }],
            fetch: vi.fn(
              async (url) => new Response(url.includes('/m=_b?') ? runtimeSrc : mutated),
            ),
          },
        ),
      ).toBeNull()
    }
  })
})
