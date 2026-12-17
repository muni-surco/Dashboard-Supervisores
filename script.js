const SUPABASE_URL = 'https://iotxurynamixapftjwze.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlvdHh1cnluYW1peGFwZnRqd3plIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIyNTc1MDYsImV4cCI6MjA5NzgzMzUwNn0.-SDfDO5vrebHnc7B2E77tbnl5nKnpM2ub2pBoSQGPOQ';

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

async function fetchAllSupabase(table, selectCols) {
  var pageSize = 1000;
  var from = 0;
  var all = [];
  while (true) {
    var res = await supabaseClient.from(table).select(selectCols).range(from, from + pageSize - 1);
    if (res.error) throw new Error('Error Supabase ' + table + ': ' + res.error.message);
    var rows = res.data || [];
    all = all.concat(rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

const SHEETS = {
  id: '1aGLYGiowhtvIzioo5zZF3rl-fnP6kBUg0ecYXrJr1-g',
  range: '2026!A:E',
  apiKey: 'AIzaSyCzFTPnZSVf9hVWKSiMMNSzq9OxjAhu-T0'
};

async function fetchSheetData(){
  try {
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEETS.id}/values/${SHEETS.range}?key=${SHEETS.apiKey}`;
    const r = await fetch(url);
    if(!r.ok) return [];
    const data = await r.json();
    return data.values || [];
  } catch(e){
    console.warn('Sheet fetch failed:', e.message);
    return [];
  }
}

function applySheetData(map){
  if(!map) return;
  SECTORES.forEach(sec => {
    const secId = sec.id.toLowerCase().replace('sector','').trim();
    const newSups = [];
    ['M','T','N'].forEach(function(tk) {
      const key = secId + '|' + tk;
      const d = map[key];
      if(!d || Object.keys(d.supervisores).length === 0) return;
      let bestName = '';
      let bestPartes = 0;
      Object.keys(d.supervisores).forEach(function(nm) {
        if(d.supervisores[nm] > bestPartes) { bestPartes = d.supervisores[nm]; bestName = nm; }
      });
      if(!bestName) return;
      const partesAvg = Math.round((bestPartes / d.count) * 22);
      const ast = Math.min(100, Math.max(60, partesAvg));
      newSups.push({ n: bestName + ' (' + tk + ')', ast: ast });
    });
    if(newSups.length > 0){
      sec.supervisores = newSups;
      sec.rendimiento = newSups.map(function(p){
        return {
          sup: p.n,
          rutas: Math.min(100, Math.max(60, Math.round(p.ast * 0.95))),
          reportes: Math.min(100, Math.max(60, Math.round(p.ast * 0.90))),
          actitud: Math.min(100, Math.max(60, Math.round(p.ast * 0.85))),
          total: Math.round((p.ast * 0.95 + p.ast * 0.90 + p.ast * 0.85) / 3)
        };
      });
    }
  });
}

function buildSupervisoresFromSheet(rows){
  if(!rows || rows.length < 2) return [];
  const map = {};
  rows.slice(1).forEach(row => {
    const sec = String(row[1] || '').trim();
    const turn = String(row[2] || '').trim().toUpperCase();
    const name = String(row[3] || '').trim();
    const partes = parseInt(row[4], 10) || 0;
    if(!sec || !name) return;
    const key = sec + '|' + turn;
    if(!map[key]) map[key] = { sector: sec, turno: turn, supervisores: {}, partesTotal: 0, count: 0 };
    map[key].supervisores[name] = (map[key].supervisores[name] || 0) + partes;
    map[key].partesTotal += partes;
    map[key].count += 1;
  });
  return map;
}

function sheetMapToTurnos(map){
  const out=[];
  Object.keys(map||{}).forEach(function(key){
    const d=map[key];
    Object.keys(d.supervisores||{}).forEach(function(nm){
      out.push({sector:normalizeSecId(d.sector),turno:d.turno,supervisor:nm,partes:d.supervisores[nm]});
    });
  });
  return out;
}

function sheetMapToSupervisorRows(map){
  const supervisores = [];
  Object.keys(map || {}).forEach(function(key){
    const d = map[key];
    let bestName = '';
    let bestSum = 0;
    Object.keys(d.supervisores || {}).forEach(function(nm){
      if(d.supervisores[nm] > bestSum){
        bestSum = d.supervisores[nm];
        bestName = nm;
      }
    });
    if(bestName){
      supervisores.push({
        sector: d.sector,
        turno: d.turno,
        supervisor: bestName,
        partes: bestSum,
        count: d.count
      });
    }
  });
  return supervisores;
}

const DS = {
  primary:'#005ea5',primaryD:'#003D6B',secondary:'#00C9A7',accent:'#F5A623',
  danger:'#E03E3E',success:'#27AE60',warning:'#F5A623',
  g3:'#D0D5E8',g5:'#8888AA',g7:'#4A4A6A',
};

let SECTORES = [];
let CACHED_INCIDENCIAS = [];
let CACHED_JEFES = {};
let CACHED_SUPERVISORS = [];
let CACHED_TURNOS = [];
let CACHED_FRANJAS_FULL = {};
let CACHED_DELITOS_FULL = {};
let CACHED_DELITOS_TIPOS_FULL = {};
let CACHED_PUNTOS_RIESGO = [];
let DATA_MAX_DATE = null;
let mapaRiesgoInstance = null;
let heatLayerRiesgo = null;
let METAS = [];
let HISTORICO_SECTORES = {};
let HISTORICO_KEY = '';
let HISTORICO_ESTADO = 'pendiente';
let HISTORICO_PENDIENTE_KEY = '';

function kpiVal(d,k){ return k.val?k.val(d):d[k.key]; }
const KPI_DEFS = [
  {key:'incDelictivas',label:'Incidencias Delictivas',unit:'',meta:'—',
   val:d=>d.incDelictivas||0,thr:d=>d.incDelictivas<=120?'verde':d.incDelictivas<=150?'amarillo':'rojo'},
  {key:'robosFrustrados',label:'Robos Frustrados',unit:'',meta:'—',
   val:d=>d.robosFrustrados,thr:d=>d.robosFrustrados>=6?'verde':d.robosFrustrados>=4?'amarillo':'rojo'},
  {key:'operativos',label:'Operativos Conjuntos',unit:'',meta:'—',
   val:d=>d.operativosConjuntos||0,thr:d=>d.operativosConjuntos>=600?'verde':d.operativosConjuntos>=400?'amarillo':'rojo'},
  {key:'coordVecinales',label:'Coord. Vecinales',unit:'',meta:'—',
   val:d=>d.coordVecinales,thr:d=>d.coordVecinales>=4?'verde':d.coordVecinales>=3?'amarillo':'rojo'},
  {key:'capturas',label:'Capturas',unit:'',meta:'—',
   val:d=>d.capturas,thr:d=>d.capturas>=5?'verde':d.capturas>=3?'amarillo':'rojo'}
];

function computeThresholds(){
  KPI_DEFS.forEach(function(k){
    var values=SECTORES.map(function(s){ return kpiVal(s,k); }).sort(function(a,b){ return a-b; });
    var n=values.length;
    if(n<3){ k._lo=values[0]; k._hi=values[n-1]; return; }
    k._lo=values[Math.floor(n/3)];
    k._hi=values[Math.ceil(2*n/3)-1];
    if(k.key==='incDelictivas'){
      k.thr=function(d){ var v=kpiVal(d,k); if(v<=k._lo)return 'verde'; if(v<=k._hi)return 'amarillo'; return 'rojo'; };
    }else{
      k.thr=function(d){ var v=kpiVal(d,k); if(v>=k._hi)return 'verde'; if(v>=k._lo)return 'amarillo'; return 'rojo'; };
    }
  });
}

const SECTOR_COLORS = [DS.primary,DS.success,DS.accent,DS.danger,'#9C27B0','#00BCD4','#FF9800','#795548','#607D8B','#E91E63','#3F51B5'];

const charts = {};
function destroyChart(id){ if(charts[id]){ charts[id].destroy(); delete charts[id]; } }

function getSectorData(){
  const v=document.getElementById('selJefe').value;
  return v==='0'?null:(SECTORES.find(s=>s.id===v)||null);
}
function getSupData(sector){
  const v=document.getElementById('selSup').value;
  if(v==='0'||!sector)return null;
  var supEntry=sector.supervisores.find(function(p){return baseName(p.n)===v;});
  var rendEntry=sector.rendimiento.find(function(r){return baseName(r.sup)===v;});
  return {sup:supEntry||null,rend:rendEntry||null};
}
function populateJefes(){
  const sel=document.getElementById('selJefe');
  const current=sel.value;
  sel.innerHTML='<option value="0">Todos los Sectores</option>'+
    SECTORES.map(s=>`<option value="${s.id}">${s.sector} — ${s.nombre}</option>`).join('');
  if([...sel.options].some(o=>o.value===current))sel.value=current;
}

const TURNO_MAP={manana:'M',tarde:'T',noche:'N'};
const LETTER_MAP={M:'manana',T:'tarde',N:'noche'};
function turnoLetter(v){ return TURNO_MAP[v]||null; }
function letterFromName(n){ var m=n.match(/\((\w)\)/); return m?m[1].toUpperCase():null; }
function baseName(n){ return (n||'').replace(/\s*\([MTN]\)\s*$/,'').trim(); }

function populateSupervisores(){
  const sel=document.getElementById('selSup');
  const sv=sel.value;
  const sid=document.getElementById('selJefe').value;
  const turno=document.getElementById('selTurno').value;
  const tl=turnoLetter(turno);
  var raw=sid==='0'
    ? SECTORES.flatMap(x=>x.supervisores)
    : (SECTORES.find(s=>s.id===sid)?.supervisores||[]);
  if(tl)raw=raw.filter(function(p){ return letterFromName(p.n)===tl; });
  var seen={};
  var lista=raw.filter(function(p){
    var b=baseName(p.n);
    if(seen[b])return false;
    seen[b]=true;
    return true;
  });
  const opts='<option value="0">Todos los Supervisores</option>'+
    lista.map(p=>`<option value="${baseName(p.n).replace(/"/g,'&quot;')}">${baseName(p.n)}</option>`).join('');
  sel.innerHTML=opts;
  if([...sel.options].some(o=>o.value===sv))sel.value=sv;else sel.value='0';
}
function statusLabel(s){
  if(s==='verde')return['verde','Cumplido'];
  if(s==='amarillo')return['amarillo','Parcial'];
  return['rojo','No cumplido'];
}

Chart.defaults.font.family="'Chivo','Segoe UI',sans-serif";
Chart.defaults.color=DS.g7;
function chartDefaults(){return{
  responsive:true,maintainAspectRatio:false,
  plugins:{legend:{display:false}}
};}
function legendPos(){ return 'right'; }
window.addEventListener('resize',function(){
  var c=charts['delitos'];
  if(c&&c.options.plugins.legend.position!==legendPos()){
    c.options.plugins.legend.position=legendPos();
    c.update();
  }
});

function onSupChange(){
  var sv=document.getElementById('selSup').value;
  if(sv&&sv!=='0'){
    var letters={};
    SECTORES.forEach(function(sec){
      sec.supervisores.forEach(function(p){
        if(baseName(p.n)===sv){
          var lt=letterFromName(p.n);
          if(lt)letters[lt]=true;
        }
      });
    });
    var keys=Object.keys(letters);
    document.getElementById('selTurno').value=keys.length===1?LETTER_MAP[keys[0]]||'':'';
  }
  updateDash();
}

function updateDash(){
  if(SECTORES.length===0)return;
  populateJefes();
  populateSupervisores();
  const s=getSectorData();
  const sup=getSupData(s);
  const fStart=document.getElementById('fechaInicio').value;
  const fEnd=document.getElementById('fechaFin').value;
  if(fStart&&fEnd){
    const d1=new Date(fStart+'T00:00:00');
    const d2=new Date(fEnd+'T00:00:00');
    const opt={day:'numeric',month:'short'};
    document.getElementById('badgePeriod').textContent=
      `${d1.toLocaleDateString('es-ES',opt)} — ${d2.toLocaleDateString('es-ES',opt)} ${d2.getFullYear()}`;
  }
  renderSelInfo(s);
  renderSupInfo(sup);
  renderKPIs(s);
  renderResumen(s);
  renderSeguridad(s);
  renderPersonal(s,sup);
  renderComparativa();
  renderMetas();
  renderSemaforo();
  renderMapaRiesgo();
  renderNuevasVistas();
}

function renderNuevasVistas(){
  if(!SECTORES.length)return;
  var s=getSectorData();
  var sectores=s?[s]:SECTORES;
  var sum=function(k){return sectores.reduce(function(a,x){return a+(Number(x[k])||0);},0);};
  var setText=function(id,value){var el=document.getElementById(id);if(el)el.textContent=value;};

  setText('vista-inc-total',fmtNum(sum('incDelictivas')));
  setText('vista-inc-frustrados',fmtNum(sum('robosFrustrados')));
  setText('vista-inc-capturas',fmtNum(sum('capturas')));
  setText('vista-cap-coordinacion',fmtNum(sum('coordVecinalesCount')));
  setText('vista-cap-total',fmtNum(sum('coordinacionCapacitacionesCount')));
  setText('vista-op-total',fmtNum(sum('operativosCount')));
  setText('vista-op-patrullaje',fmtNum(sum('patrullajeCount')));
  setText('vista-op-serenazgo-sf',fmtNum(sum('serenazgoSinFronteras')));
  setText('vista-op-patrullaje-integrado',fmtNum(sum('patrullajeIntegradoCount')));
  setText('vista-op-patrullaje-extraordinario',fmtNum(sum('patrullajeExtraordinario')));

  var tipoData=s&&s.tiposDelito?(s.tiposDelito):{};
  if(!s){
    tipoData={};
    SECTORES.forEach(function(x){
      Object.keys(x.tiposDelito||{}).forEach(function(k){
        tipoData[k]=(tipoData[k]||0)+(x.tiposDelito[k]||0);
      });
    });
  }
  destroyChart('vistaIncTipo');
  charts['vistaIncTipo']=new Chart(document.getElementById('vistaIncTipo'),{
    type:'doughnut',
    data:{labels:Object.keys(tipoData),datasets:[{data:Object.values(tipoData),backgroundColor:[DS.primary,DS.success,DS.warning,DS.danger,DS.g5],borderWidth:2,borderColor:'#fff'}]},
    options:{...chartDefaults(),plugins:{legend:{position:legendPos(),labels:{boxWidth:9,font:{size:10},padding:8}}}}
  });

  var franjas=s&&s.franjas?s.franjas:(SECTORES[0]?SECTORES[0].franjas.map(function(f,i){
    return {l:f.l,v:SECTORES.reduce(function(a,x){return a+(x.franjas[i]?x.franjas[i].v:0);},0)};
  }):[]);
  var labels=sectores.map(function(x){return x.id;});
  destroyChart('vistaIncTurno');
  charts['vistaIncTurno']=new Chart(document.getElementById('vistaIncTurno'),{
    type:'bar',
    data:{labels:franjas.map(function(f){return f.l;}),datasets:[{label:'Delitos',data:franjas.map(function(f){return f.v;}),backgroundColor:[DS.primary,DS.success,DS.warning,DS.danger],borderRadius:4}]},
    options:{...chartDefaults(),plugins:{legend:{display:false}}}
  });

  destroyChart('vistaIncCapturas');
  charts['vistaIncCapturas']=new Chart(document.getElementById('vistaIncCapturas'),{
    type:'bar',
    data:{labels:labels,datasets:[{label:'Capturas',data:sectores.map(function(x){return x.capturas||0;}),backgroundColor:DS.primary,borderRadius:4}]},
    options:{...chartDefaults(),plugins:{legend:{display:false}}}
  });

  destroyChart('vistaCapChart');
  charts['vistaCapChart']=new Chart(document.getElementById('vistaCapChart'),{
    type:'bar',
    data:{labels:labels,datasets:[{label:'Capacitaciones',data:sectores.map(function(x){return x.coordinacionCapacitacionesCount||0;}),backgroundColor:DS.secondary,borderRadius:4}]},
    options:{...chartDefaults(),plugins:{legend:{display:false}}}
  });

  destroyChart('vistaOperativosChart');
  charts['vistaOperativosChart']=new Chart(document.getElementById('vistaOperativosChart'),{
    type:'bar',
    data:{labels:labels,datasets:[{label:'Operativos',data:sectores.map(function(x){return x.operativosCount||0;}),backgroundColor:DS.primary,borderRadius:4}]},
    options:{...chartDefaults(),plugins:{legend:{display:false}}}
  });

  destroyChart('vistaSerenazgoSFChart');
  charts['vistaSerenazgoSFChart']=new Chart(document.getElementById('vistaSerenazgoSFChart'),{
    type:'bar',
    data:{labels:labels,datasets:[{label:'Serenazgo sin Fronteras',data:sectores.map(function(x){return x.serenazgoSinFronteras||0;}),backgroundColor:DS.secondary,borderRadius:4}]},
    options:{...chartDefaults(),plugins:{legend:{display:false}}}
  });

  destroyChart('vistaPatrullajeIntegradoChart');
  charts['vistaPatrullajeIntegradoChart']=new Chart(document.getElementById('vistaPatrullajeIntegradoChart'),{
    type:'bar',
    data:{labels:labels,datasets:[{label:'Patrullaje Integrado',data:sectores.map(function(x){return x.patrullajeIntegradoCount||0;}),backgroundColor:DS.accent,borderRadius:4}]},
    options:{...chartDefaults(),plugins:{legend:{display:false}}}
  });

  destroyChart('vistaPatrullajeExtraChart');
  charts['vistaPatrullajeExtraChart']=new Chart(document.getElementById('vistaPatrullajeExtraChart'),{
    type:'bar',
    data:{labels:labels,datasets:[{label:'Patrullaje Extraordinario',data:sectores.map(function(x){return x.patrullajeExtraordinario||0;}),backgroundColor:DS.primary,borderRadius:4}]},
    options:{...chartDefaults(),plugins:{legend:{display:false}}}
  });

  function agregarComisarias(propiedad){
    var totales={};
    sectores.forEach(function(x){
      Object.keys(x[propiedad]||{}).forEach(function(comisaria){
        totales[comisaria]=(totales[comisaria]||0)+Number(x[propiedad][comisaria]||0);
      });
    });
    return Object.keys(totales).map(function(comisaria){
      return [comisaria,totales[comisaria]];
    }).sort(function(a,b){return b[1]-a[1];});
  }
  function renderPatrullajeComisaria(chartId,propiedad,nombre){
    var entradas=agregarComisarias(propiedad);
    destroyChart(chartId);
    charts[chartId]=new Chart(document.getElementById(chartId),{
      type:'doughnut',
      data:{labels:entradas.map(function(e){return e[0];}),datasets:[{
        label:nombre,
        data:entradas.map(function(e){return e[1];}),
        backgroundColor:entradas.map(function(e,i){return SECTOR_COLORS[i%SECTOR_COLORS.length];}),
        borderColor:'#fff',
        borderWidth:2
      }]},
      options:{...chartDefaults(),
        plugins:{legend:{display:true,position:'right',labels:{
          boxWidth:9,font:{size:9},padding:8,
          generateLabels:function(chart){
            return Chart.overrides.doughnut.plugins.legend.labels.generateLabels(chart).map(function(item){
              return {...item,text:item.text+' · '+fmtNum(chart.data.datasets[0].data[item.index])};
            });
          }
        }}}
      }
    });
  }
  renderPatrullajeComisaria('vistaPatrullajeIntegradoComisariaChart','patrullajeIntegradoComisarias','Patrullaje Integrado');
  renderPatrullajeComisaria('vistaPatrullajeExtraComisariaChart','patrullajeExtraordinarioComisarias','Patrullaje Extraordinario');

  renderPatrullajeMensual();
}

function renderPatrullajeMensual(){
  var fStart=document.getElementById('fechaInicio').value;
  var fEnd=document.getElementById('fechaFin').value;
  var turno=document.getElementById('selTurno').value;
  var sector=getSectorData();
  var mensual={};

  CACHED_INCIDENCIAS.forEach(function(row){
    if(sector&&normalizarSector(row.sector)!==sector.id)return;
    if(turno&&clasificarTurno(row.turno)!==turno)return;
    var tipo=String(row.tipo||'').toLowerCase();
    var subtipo=String(row.subtipo||'').trim().toUpperCase();
    var esExtraordinarioOperativo=tipo.indexOf('operativo')!==-1&&subtipo==='CONJUNTO PNP (EXTRAORDINARIO)';
    if(!esExtraordinarioOperativo&&(tipo.indexOf('patrullaje')===-1||tipo.indexOf('operativo')!==-1))return;
    var fecha=String(row.fecha_apertura||'').slice(0,10);
    if(!fecha||isNaN(new Date(fecha+'T00:00:00').getTime()))return;
    if(fStart&&fecha<fStart)return;
    if(fEnd&&fecha>fEnd)return;
    var mes=fecha.slice(0,7);
    mensual[mes]=(mensual[mes]||0)+1;
  });

  var meses=Object.keys(mensual).sort();
  if(fStart&&fEnd){
    meses=[];
    var inicio=new Date(fStart.slice(0,7)+'-01T00:00:00');
    var fin=new Date(fEnd.slice(0,7)+'-01T00:00:00');
    while(inicio<=fin){
      meses.push(inicio.getFullYear()+'-'+String(inicio.getMonth()+1).padStart(2,'0'));
      inicio.setMonth(inicio.getMonth()+1);
    }
  }
  destroyChart('vistaOpHistPatrullaje');
  charts['vistaOpHistPatrullaje']=new Chart(document.getElementById('vistaOpHistPatrullaje'),{
    type:'line',
    data:{
      labels:meses.map(function(mes){
        var partes=mes.split('-');
        return new Date(Number(partes[0]),Number(partes[1])-1,1).toLocaleDateString('es-PE',{month:'short',year:'2-digit'});
      }),
      datasets:[{label:'Patrullajes (total)',data:meses.map(function(mes){return mensual[mes]||0;}),borderColor:DS.primary,backgroundColor:DS.primary+'22',fill:true,tension:0,borderWidth:2}]
    },
    options:{...chartDefaults(),plugins:{legend:{display:false}}}
  });
}

function renderSelInfo(s){
  const box=document.getElementById('sel-info-box');
  if(!s){box.innerHTML='';return;}
  box.innerHTML=`<div class="sel-info">
    <div class="sel-avatar">${s.initials}</div>
    <div class="sel-data"><h3>${s.nombre}</h3><p>${s.sector} · Jefe de Área C4</p></div>
  </div>`;
}

function renderSupInfo(sup){
  const box=document.getElementById('sup-info-box');
  if(!sup){box.innerHTML='';return;}
  const r=sup.rend,total=r?r.total:0,ast=sup.sup?sup.sup.ast:0;
  const cls=total>=90?'verde':total>=75?'amarillo':'rojo';
  const turno=sup.sup?.n.includes('(M)')?'Mañana':sup.sup?.n.includes('(T)')?'Tarde':sup.sup?.n.includes('(N)')?'Noche':'—';
  box.innerHTML=`<div class="sel-info" style="background:linear-gradient(135deg,var(--csd),var(--cs));margin-bottom:var(--s3);padding:var(--s3) var(--s4);">
    <div class="sel-avatar" style="background:var(--cp);color:#fff;width:38px;height:38px;font-size:13px;">${sup.sup?.n.match(/^(\w)/)?.[1]||'S'}</div>
    <div class="sel-data"><h3 style="font-size:var(--tsm);">${sup.sup?.n||'—'}</h3>
      <p style="font-size:var(--txs);">Turno ${turno} · Asistencia: ${ast}% · Puntaje: ${total}</p></div>
    <div class="sel-score" style="margin-left:auto;">
      <div class="score-n" style="font-size:24px;">${total}</div>
      <div class="score-l" style="font-size:10px;">Rendimiento</div>
      <div class="kpi-pill ${cls}" style="margin-top:4px;padding:2px 7px;"><span class="dot ${cls}"></span><span style="font-size:10px;">${statusLabel(cls)[1]}</span></div>
    </div>
  </div>`;
}

function renderKPIs(s){
  const row=document.getElementById('kpi-row');
  const aggK=(k)=>{
    const vals=SECTORES.map(x=>kpiVal(x,k));
    if(typeof vals[0]!=='number')return vals.reduce((a,b)=>a+b,0);
    if(k.unit==='%')return Math.round(vals.reduce((a,b)=>a+b,0)/vals.length);
    return vals.reduce((a,b)=>a+b,0);
  };
  const avgSt=(k)=>{
    if(s)return k.thr(s);
    const v=SECTORES.map(x=>k.thr(x));
    return v.some(x=>x==='rojo')?'rojo':v.some(x=>x==='amarillo')?'amarillo':'verde';
  };
  var curSup = document.getElementById('selSup') ? document.getElementById('selSup').value : '0';
  var supRow = null;
  if(curSup && curSup !== '0' && s){
    var sRows = supervisorRows();
    supRow = sRows.find(function(r){ return r.sup === curSup && r.sec === s.id; });
    if(!supRow) supRow = sRows.find(function(r){ return r.sup === curSup; });
  }
  var incTotal=supRow?(supRow.inc||0):(s?(s.incTotal||0):SECTORES.reduce((a,x)=>a+(x.incTotal||0),0));
  var incDetalle=(s?'Sector '+s.id:'Todos los sectores')+(curSup&&curSup!=='0'?' · '+curSup:'')+' · registros del período';
  row.innerHTML=`<div class="kpi-card verde" id="card-total-incidencias">
    <div class="kpi-lbl">Total de Incidencias</div>
    <div class="kpi-val" id="total-incidencias">${fmtNum(incTotal)}</div>
    <div class="kpi-tgt" id="total-incidencias-detalle">${incDetalle}</div>
    <div class="kpi-pill verde"><span class="dot verde"></span>Registros del período</div>
  </div>`+KPI_DEFS.map(k=>{
    var v=s?kpiVal(s,k):aggK(k);
    if(k.key === 'incDelictivas' && supRow){
      v = supRow.inc;
    }
    const st=avgSt(k),[cls,lbl]=statusLabel(st);
    return `<div class="kpi-card ${cls}">
      <div class="kpi-lbl">${k.label}</div>
      <div class="kpi-val">${fmtNum?fmtNum(v):v}${k.unit}</div>
      <div class="kpi-tgt">${k.meta}</div>
      <div class="kpi-pill ${cls}"><span class="dot ${cls}"></span>${lbl}</div>
    </div>`;
  }).join('');
  row.style.gridTemplateColumns='repeat(6,1fr)';
}

function renderResumen(s){
  destroyChart('delitos');
  const delData=s?s.tiposDelito:(()=>{
    const keys=Object.keys(SECTORES[0].tiposDelito),agg={};
    keys.forEach(k=>{agg[k]=SECTORES.reduce((a,x)=>a+(x.tiposDelito[k]||0),0);});
    return agg;
  })();
  charts['delitos']=new Chart(document.getElementById('chartDelitos'),{
    type:'doughnut',
    data:{labels:Object.keys(delData),datasets:[{data:Object.values(delData),
      backgroundColor:[DS.primary,DS.success,DS.warning,DS.danger,DS.g5],
      borderWidth:2,borderColor:'#fff'}]},
    options:{...chartDefaults(),plugins:{legend:{display:true,position:legendPos(),align:'center',labels:{boxWidth:9,font:{size:10},padding:8}}}}
  });
  const supsData=s?s.supervisores:SECTORES.flatMap(x=>x.supervisores.map(p=>({...p,n:x.sector.replace('Sector ','')+' '+p.n})));
  document.getElementById('asistencia-prog').innerHTML=supsData.sort((a,b)=>b.ast-a.ast).slice(0,6).map(p=>{
    const cls=p.ast>=95?'verde':p.ast>=85?'amarillo':'rojo';
    return `<div class="prog-row"><span class="prog-name">${p.n}</span>
      <div class="prog-track"><div class="prog-bar ${cls}" style="width:${p.ast}%"></div></div>
      <span class="prog-val">${p.ast}%</span></div>`;
  }).join('');
}

function renderSeguridad(s){
  const d=s||{};
  const sum=k=>SECTORES.reduce((a,x)=>a+(x[k]||0),0);
  const avg=k=>Math.round(SECTORES.reduce((a,x)=>a+(x[k]||0),0)/SECTORES.length*10)/10;
  var curSup = document.getElementById('selSup') ? document.getElementById('selSup').value : '0';
  var sr = null;
  if(curSup && curSup !== '0' && s){
    var sRows = supervisorRows();
    sr = sRows.find(function(r){ return r.sup === curSup && r.sec === s.id; });
    if(!sr) sr = sRows.find(function(r){ return r.sup === curSup; });
  }
  var supInc = sr ? (sr.delitos||0) : null;
  document.getElementById('s-incidentes').textContent=supInc!==null?fmtNum(supInc):(s?fmtNum(d.incDelictivas||0):fmtNum(sum('incDelictivas')));
  document.getElementById('s-frustrados').textContent=s?fmtNum(d.frustrados):fmtNum(sum('frustrados'));
  document.getElementById('s-patrullaje-integrado').textContent=s?fmtNum(d.patrullajeIntegradoCount||0):fmtNum(sum('patrullajeIntegradoCount'));
  document.getElementById('s-coordinacion').textContent=s?fmtNum(d.coordinacionCapacitacionesCount||0):fmtNum(sum('coordinacionCapacitacionesCount'));
  document.getElementById('s-respuesta').textContent=s?d.tasaResp?d.tasaResp+' min':'—':avg('tasaResp')?avg('tasaResp').toFixed(1)+' min':'—';
  let franData=s?JSON.parse(JSON.stringify(d.franjas)):SECTORES[0].franjas.map((f,i)=>({...f,v:Math.round(SECTORES.reduce((a,x)=>a+x.franjas[i].v,0))}));
  if(sr && sr.turnos && sr.turnos.length > 0){
    franData = franData.map(function(f){
      var letter = f.l.indexOf('06–12') !== -1 || f.l.indexOf('Mañana') !== -1 ? 'M' :
                   f.l.indexOf('12–18') !== -1 || f.l.indexOf('Tarde') !== -1 ? 'T' :
                   f.l.indexOf('18–24') !== -1 || f.l.indexOf('Noche') !== -1 ? 'N' : null;
      if(letter && sr.turnos.indexOf(letter) === -1){
        return Object.assign({}, f, { v: 0 });
      }
      return f;
    });
  }
  document.getElementById('franja-chart').innerHTML=franData.map(f=>{
    const maxVal=Math.max(...franData.map(fd=>fd.v))||1;
    const w=Math.round((f.v/maxVal)*90)+10;
    return `<div class="franja-row"><span class="franja-label">${f.l}</span>
      <div class="franja-bar" style="width:${w}%;background:${f.c};min-width:32px;">${f.v}</div>
      <span style="font-size:11px;color:var(--g5);margin-left:6px;">${f.v} casos</span></div>`;
  }).join('');
  const delData=s?d.tiposDelito:(()=>{
    const keys=Object.keys(SECTORES[0].tiposDelito),agg={};
    keys.forEach(k=>{agg[k]=SECTORES.reduce((sx,x)=>sx+(x.tiposDelito[k]||0),0);});
    return agg;
  })();
  destroyChart('tiposDelito');
  charts['tiposDelito']=new Chart(document.getElementById('chartTiposDelito'),{
    type:'bar',
    data:{labels:Object.keys(delData),datasets:[{label:'Casos',data:Object.values(delData),
      backgroundColor:DS.primary+'CC',borderRadius:5}]},
    options:{...chartDefaults(),scales:{y:{beginAtZero:true,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11}}}}}
  });
}

function renderOperaciones(s){
  const d=s||{};
  const sum=k=>SECTORES.reduce((a,x)=>a+(x[k]||0),0);
  document.getElementById('o-operativos').textContent=s?d.operativosCount:sum('operativosCount');
  document.getElementById('o-capturas').textContent=s?d.capturas:sum('capturas');
}

function renderPersonal(s,sup){
  if(!document.getElementById('p-asist'))return;
  const d=s||{};
  const supsRaw=s?d.supervisores:SECTORES.flatMap(x=>x.supervisores.map(p=>({...p,n:x.sector.replace('Sector ','')+' '+p.n,sec:x.sector.replace('Sector ','')})));
  const avgAst=supsRaw.length?Math.round(supsRaw.reduce((a,p)=>a+p.ast,0)/supsRaw.length):0;
  document.getElementById('p-asist').textContent=sup?(sup.sup?.ast||0)+'%':avgAst+'%';
  document.getElementById('p-tard').textContent='—';
  document.getElementById('p-disc').textContent='—';
  document.getElementById('p-rot').textContent='—';
  const allSups=sup?supsRaw.filter(p=>baseName(p.n)===baseName(sup.sup?.n)):supsRaw;
  document.getElementById('rank-asistencia').innerHTML=allSups.sort((a,b)=>b.ast-a.ast).slice(0,8).map(p=>{
    const cls=p.ast>=95?'verde':p.ast>=85?'amarillo':'rojo';
    const hl=sup?' style="background:var(--cpl);border-radius:var(--rmd);padding:4px 6px;"':'';
    return `<div class="prog-row"${hl}><span class="prog-name">${p.n}</span>
      <div class="prog-track"><div class="prog-bar ${cls}" style="width:${p.ast}%"></div></div>
      <span class="prog-val">${p.ast}%</span></div>`;
  }).join('');
  const turnoAvg=m=>{
    const match=supsRaw.filter(p=>p.n.includes(m));
    return match.length?Math.round(match.reduce((a,p)=>a+p.ast,0)/match.length):0;
  };
  destroyChart('turnos');
  charts['turnos']=new Chart(document.getElementById('chartTurnos'),{
    type:'bar',
    data:{labels:['Turno Mañana','Turno Tarde','Turno Noche'],
      datasets:[{label:'Asistencia %',
        data:[turnoAvg('(M)'),turnoAvg('(T)'),turnoAvg('(N)')],
        backgroundColor:[DS.primary,DS.primary+'BB',DS.primary+'88'],borderRadius:6}]},
    options:{...chartDefaults(),scales:{y:{min:70,max:100,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11}}}}}
  });
  const rendRaw=s?d.rendimiento:SECTORES.flatMap(x=>x.rendimiento.map(r=>({...r,sup:x.sector.replace('Sector ','')+' '+r.sup,sec:x.sector.replace('Sector ','')})));
  const allRend=sup?rendRaw.filter(r=>baseName(r.sup)===baseName(sup.rend?.sup)):rendRaw;
  const tbl=document.getElementById('tbl-rendimiento');
  tbl.innerHTML=`<thead><tr>
    <th>${s?'':'Sector '}Supervisor</th><th class="num">Rutas %</th><th class="num">Reportes %</th>
    <th class="num">Actitud</th><th class="num">Puntaje Total</th><th>Semáforo</th>
  </tr></thead><tbody>`+allRend.slice(0,10).map(r=>{
    const cls=r.total>=90?'verde':r.total>=75?'amarillo':'rojo';
    return `<tr><td>${r.sup}</td><td class="num">${r.rutas}</td><td class="num">${r.reportes}</td>
      <td class="num">${r.actitud}</td><td class="num"><strong>${r.total}</strong></td>
      <td><span class="status-badge ${cls}"><span class="dot ${cls}"></span>${statusLabel(cls)[1]}</span></td></tr>`;
  }).join('')+'</tbody>';
}

function renderCoordinacion(s){
  const d=s||{};
  const sum=k=>SECTORES.reduce((a,x)=>a+(x[k]||0),0);
  document.getElementById('c-coord').textContent=s?d.coordVecinales:sum('coordVecinales');
  const comis=s?d.comisarias:[...new Set(SECTORES.flatMap(x=>x.comisarias))];
  document.getElementById('comisarias-tags').innerHTML=comis.map(c=>`<span class="coord-tag">${c}</span>`).join('');
}

/* ── COMPARATIVA ── */
function fmtNum(v){ return (v===null||v===undefined)?'—':v.toLocaleString('en-US'); }
function sectorSortKey(id){
  var m=String(id||'').toUpperCase().match(/^(\d+)([A-Z]?)/);
  return m?{n:parseInt(m[1],10),l:m[2]||''}:{n:9999,l:String(id||'')};
}
function sectoresSorted(){
  return SECTORES.slice().sort(function(a,b){
    var ka=sectorSortKey(a.id), kb=sectorSortKey(b.id);
    return (ka.n-kb.n) || (ka.l<kb.l?-1:ka.l>kb.l?1:0) || String(a.id).localeCompare(String(b.id));
  });
}

function respStatus(v){
  if(!(v>0))return 'rojo';
  var vals=SECTORES.map(function(s){ return s.tasaResp; }).filter(function(x){ return x>0; }).sort(function(a,b){ return a-b; });
  if(!vals.length)return 'rojo';
  var lo=vals[Math.floor(vals.length/3)];
  var hi=vals[Math.floor(2*vals.length/3)];
  if(v<=lo)return 'verde';
  if(v<=hi)return 'amarillo';
  return 'rojo';
}
function respStatusColor(v){
  var st=respStatus(v);
  return st==='verde'?DS.success:st==='amarillo'?DS.warning:DS.danger;
}

function grupoTipo(k){ var p=String(k||'').split(' - ')[0]; return p||String(k); }
function valTipoDelito(s,g){ var v=0; Object.keys(s.tiposDelito||{}).forEach(function(k){ if(grupoTipo(k)===g)v+=s.tiposDelito[k]; }); return v; }
function sectorTopDelito(s){
  var agg={};
  Object.keys(s.tiposDelito||{}).forEach(function(k){ var g=grupoTipo(k); agg[g]=(agg[g]||0)+s.tiposDelito[k]; });
  var keys=Object.keys(agg);
  if(!keys.length)return null;
  var best=keys[0],max=agg[best];
  keys.forEach(function(k){ if(agg[k]>max){ max=agg[k]; best=k; } });
  return {name:best,val:max};
}
function topDelitosGlobal(n){
  var agg={};
  SECTORES.forEach(function(s){
    Object.keys(s.tiposDelito||{}).forEach(function(k){ var g=grupoTipo(k); agg[g]=(agg[g]||0)+s.tiposDelito[k]; });
  });
  return Object.keys(agg).map(function(k){ return [k,agg[k]]; }).sort(function(a,b){ return b[1]-a[1]; }).slice(0,n);
}
function delitosTipoGlobal(n){
  var agg={};
  Object.keys(CACHED_DELITOS_TIPOS_FULL||{}).forEach(function(sec){
    var byF=CACHED_DELITOS_TIPOS_FULL[sec];
    Object.keys(byF).forEach(function(f){
      Object.keys(byF[f]).forEach(function(k){ agg[k]=(agg[k]||0)+byF[f][k]; });
    });
  });
  return Object.keys(agg).map(function(k){ return [k,agg[k]]; }).sort(function(a,b){ return b[1]-a[1]; }).slice(0,n);
}
function valDelitoTipo(s,g){
  var byF=(CACHED_DELITOS_TIPOS_FULL||{})[s.id];
  if(!byF)return 0;
  var v=0;
  Object.keys(byF).forEach(function(f){
    Object.keys(byF[f]).forEach(function(k){ if(grupoTipo(k)===g)v+=byF[f][k]; });
  });
  return v;
}
function kpiStatus(k,sec){
  try{ return k.thr(sec); }catch(e){ return 'rojo'; }
}

function pad2(n){ return ('0'+n).slice(-2); }

function compMonthlySeries(sectorId){
  var ref=DATA_MAX_DATE?new Date(DATA_MAX_DATE+'T00:00:00'):new Date();
  if(isNaN(ref))ref=new Date();
  var MESES=['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
  var months=[];
  for(var i=5;i>=0;i--){
    var d=new Date(ref.getFullYear(),ref.getMonth()-i,1);
    months.push({key:d.getFullYear()+'-'+pad2(d.getMonth()+1),
      label:MESES[d.getMonth()]+' '+String(d.getFullYear()).slice(-2),
      delitos:0,capacitaciones:0,operativos:0,patrullaje:0,puntosRiesgo:0});
  }
  var idx={};
  months.forEach(function(m){ idx[m.key]=m; });
  var turno=document.getElementById('selTurno').value;
  (CACHED_INCIDENCIAS||[]).forEach(function(row){
    if(normalizarSector(row.sector)!==sectorId)return;
    var fd=row.fecha_apertura?new Date(row.fecha_apertura):null;
    if(!fd||isNaN(fd))return;
    var m=idx[fd.getFullYear()+'-'+pad2(fd.getMonth()+1)];
    if(!m)return;
    if(turno&&clasificarTurno(row.turno)!==turno)return;
    var tipoU=String(row.tipo||'').trim().toUpperCase();
    var subtipo=String(row.subtipo||'').trim().toUpperCase();
    var esDelito=String(row.sub_clasificacion||'').toLowerCase().trim()==='delitos';
    if(esDelito)m.delitos++;
    if(tipoU.indexOf('OPERATIVO')!==-1&&['CONJUNTO PNP (EXTRAORDINARIO)','CONJUNTO PNP (CIA-INTEGRADO)','RONDAS MIXTAS (MUNICIPIO, VECINOS, PNP)'].indexOf(subtipo)!==-1)m.operativos++;
    if(tipoU==='PATRULLAJE INTEGRADO PNP')m.patrullaje++;
    if(tipoU==='COORDINACION VECINAL'&&['CAPACITACIONES VECINOS','CAPACITACION ESCOLARES','CAPACITACIONES VIGILANTES'].indexOf(subtipo)!==-1)m.capacitaciones++;
    if(esDelito&&row.latitud!=null&&row.longitud!=null&&row.latitud!==''&&row.longitud!=='')m.puntosRiesgo++;
  });
  return months;
}

function renderCompMonthlyCharts(months){
  var labels=months.map(function(m){ return m.label; });
  var defs=[
    ['compInc','chartCompInc','Incidencia Delictiva','delitos',DS.danger],
    ['compCoord','chartCompCoord','Capacitaciones','capacitaciones',DS.secondary],
    ['compOpConj','chartCompOpConj','Operativos conjuntos','operativos',DS.primaryD],
    ['compPatrInt','chartCompPatrInt','Patrullaje Integrado','patrullaje',DS.primary],
    ['compPuntosRiesgo','chartCompPuntosRiesgo','Puntos de Riesgo','puntosRiesgo',DS.accent]
  ];
  defs.forEach(function(d){
    destroyChart(d[0]);
    charts[d[0]]=new Chart(document.getElementById(d[1]),{
      type:'bar',
      data:{labels:labels,datasets:[{label:d[2],data:months.map(function(m){ return m[d[3]]; }),backgroundColor:d[4],borderRadius:4}]},
      options:{...chartDefaults(),
        scales:{x:{grid:{display:false}},y:{beginAtZero:true,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11}}}}}
    });
  });
}

function renderCompSectores(){
  if(!SECTORES.length)return;
  var sectorSel=getSectorData();
  if(sectorSel){
    renderCompMonthlyCharts(compMonthlySeries(sectorSel.id));
    renderCompSectoresTable([sectorSel]);
    return;
  }
  var secs=sectoresSorted();
  var puntosBySector={};
  (CACHED_PUNTOS_RIESGO||[]).forEach(function(p){ puntosBySector[p.sector]=(puntosBySector[p.sector]||0)+(p.cnt||0); });

  destroyChart('compInc');
  charts['compInc']=new Chart(document.getElementById('chartCompInc'),{
    type:'bar',
    data:{labels:secs.map(function(s){ return s.id; }),
      datasets:[{label:'Incidencia Delictiva',data:secs.map(function(s){ return s.incDelictivas||0; }),
        backgroundColor:DS.danger,borderRadius:4}]},
    options:{...chartDefaults(),
      scales:{x:{grid:{display:false}},y:{beginAtZero:true,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11}}}}}
  });

  var capDefs=[{k:'vecinos',l:'Capacitaciones vecinos',c:DS.primary},{k:'escolares',l:'Capacitación escolares',c:DS.secondary},{k:'vigilantes',l:'Capacitaciones vigilantes',c:DS.accent}];
  destroyChart('compCoord');
  charts['compCoord']=new Chart(document.getElementById('chartCompCoord'),{
    type:'bar',
    data:{labels:secs.map(function(s){ return s.id; }),
      datasets:capDefs.map(function(d){ return {label:d.l,data:secs.map(function(s){ return (s.capacitacionesDetalle||{})[d.k]||0; }),backgroundColor:d.c,borderRadius:3}; })},
    options:{...chartDefaults(),plugins:{legend:{display:true,position:'bottom',labels:{boxWidth:10,font:{size:10}}}},
      scales:{x:{stacked:true,grid:{display:false}},y:{stacked:true,beginAtZero:true,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11}}}}}
  });

  destroyChart('compPatrInt');
  charts['compPatrInt']=new Chart(document.getElementById('chartCompPatrInt'),{
    type:'bar',
    data:{labels:secs.map(function(s){ return s.id; }),
      datasets:[{label:'Patrullaje Integrado',data:secs.map(function(s){ return s.patrullajeIntegradoCount||0; }),
        backgroundColor:secs.map(function(s,i){ return SECTOR_COLORS[i%SECTOR_COLORS.length]; }),borderRadius:4}]},
    options:{...chartDefaults(),
      scales:{x:{grid:{display:false}},y:{beginAtZero:true,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11}}}}}
  });

  destroyChart('compOpConj');
  charts['compOpConj']=new Chart(document.getElementById('chartCompOpConj'),{
    type:'bar',
    data:{labels:secs.map(function(s){ return s.id; }),
      datasets:[{label:'Operativos conjuntos con PNP',data:secs.map(function(s){ return s.operativosConjuntos||0; }),backgroundColor:DS.primaryD,borderRadius:4}]},
    options:{...chartDefaults(),
      scales:{x:{grid:{display:false}},y:{beginAtZero:true,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11}}}}}
  });

  destroyChart('compPuntosRiesgo');
  charts['compPuntosRiesgo']=new Chart(document.getElementById('chartCompPuntosRiesgo'),{
    type:'bar',
    data:{labels:secs.map(function(s){ return s.id; }),
      datasets:[{label:'Puntos de Riesgo',data:secs.map(function(s){ return puntosBySector[s.id]||0; }),
        backgroundColor:DS.accent,borderRadius:4}]},
    options:{...chartDefaults(),
      scales:{x:{grid:{display:false}},y:{beginAtZero:true,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11}}}}}
  });

  renderCompSectoresTable(secs);
}

function renderCompSectoresTable(secs){
  var puntosBySector={};
  (CACHED_PUNTOS_RIESGO||[]).forEach(function(p){ puntosBySector[p.sector]=(puntosBySector[p.sector]||0)+(p.cnt||0); });
  var thead='<thead><tr><th>#</th><th>Sector</th><th>Jefe de Área</th>'+
    '<th class="num">Incidencia Delictiva</th><th class="num">Capacitaciones</th>'+
    '<th class="num">Oper. Conjuntos</th><th class="num">Patr. Integrado</th><th class="num">Puntos de Riesgo</th></tr></thead>';
  var tbody='<tbody>'+secs.map(function(s,idx){
    var stInc=kpiStatus(KPI_DEFS[0],s);
    var stOp=kpiStatus(KPI_DEFS[2],s);
    return '<tr><td>'+(idx+1)+'</td><td><strong>'+s.id+'</strong></td><td>'+s.nombre+'</td>'+
      '<td class="num st-'+stInc+'">'+fmtNum(s.incDelictivas||0)+'</td>'+
      '<td class="num">'+fmtNum(s.coordinacionCapacitacionesCount||0)+'</td>'+
      '<td class="num st-'+stOp+'">'+fmtNum(s.operativosConjuntos||0)+'</td>'+
      '<td class="num">'+fmtNum(s.patrullajeIntegradoCount||0)+'</td>'+
      '<td class="num">'+fmtNum(puntosBySector[s.id]||0)+'</td></tr>';
  }).join('')+'</tbody>';
  document.getElementById('tbl-comp-sectores').innerHTML=thead+tbody;
}

function turnosSupervisor(secId, name){
  var total=0;
  (CACHED_TURNOS||[]).forEach(function(t){
    if(t.sector===secId&&t.supervisor===name)total+=t.partes;
  });
  return total;
}
function franjasTurnosFull(incidencias, fStart, fEnd){
  var fr={};
  incidencias.forEach(function(row){
    var secId=normalizarSector(row.sector);
    if(!fr[secId])fr[secId]={M:0,T:0,N:0,O:0};
    if(fStart||fEnd){
      var fd=row.fecha_apertura?new Date(row.fecha_apertura):null;
      if(fd&&!isNaN(fd)){
        if(fStart&&fd<new Date(fStart+'T00:00:00'))return;
        if(fEnd&&fd>new Date(fEnd+'T23:59:59'))return;
      }
    }
    var f=clasificarFranja(row.turno);
    if(f==='06–12h')fr[secId].M++;
    else if(f==='12–18h')fr[secId].T++;
    else if(f==='18–24h')fr[secId].N++;
    else fr[secId].O++;
  });
  return fr;
}
function franjasDelitosFull(incidencias, fStart, fEnd){
  var fr={};
  incidencias.forEach(function(row){
    if(String(row.sub_clasificacion||'').toLowerCase().trim()!=='delitos')return;
    var secId=normalizarSector(row.sector);
    if(!fr[secId])fr[secId]={M:0,T:0,N:0,O:0};
    if(fStart||fEnd){
      var fd=row.fecha_apertura?new Date(row.fecha_apertura):null;
      if(fd&&!isNaN(fd)){
        if(fStart&&fd<new Date(fStart+'T00:00:00'))return;
        if(fEnd&&fd>new Date(fEnd+'T23:59:59'))return;
      }
    }
    var f=clasificarFranja(row.turno);
    if(f==='06–12h')fr[secId].M++;
    else if(f==='12–18h')fr[secId].T++;
    else if(f==='18–24h')fr[secId].N++;
    else fr[secId].O++;
  });
  return fr;
}
function sectorDelitos(s){
  var full=CACHED_DELITOS_FULL&&CACHED_DELITOS_FULL[s.id];
  if(!full)return 0;
  return (full.M||0)+(full.T||0)+(full.N||0)+(full.O||0);
}
function franjaDelitosFull(s, lt){
  var full=CACHED_DELITOS_FULL&&CACHED_DELITOS_FULL[s.id];
  if(full&&lt)return full[lt]||0;
  return 0;
}
function franjasDelitosTiposFull(incidencias, fStart, fEnd){
  var fr={};
  incidencias.forEach(function(row){
    if(String(row.sub_clasificacion||'').toLowerCase().trim()!=='delitos')return;
    var secId=normalizarSector(row.sector);
    var f=clasificarFranja(row.turno);
    var key=f==='06–12h'?'M':f==='12–18h'?'T':f==='18–24h'?'N':'O';
    if(!fr[secId])fr[secId]={M:{},T:{},N:{},O:{}};
    if(fStart||fEnd){
      var fd=row.fecha_apertura?new Date(row.fecha_apertura):null;
      if(fd&&!isNaN(fd)){
        if(fStart&&fd<new Date(fStart+'T00:00:00'))return;
        if(fEnd&&fd>new Date(fEnd+'T23:59:59'))return;
      }
    }
    var k=row.tipo||'Otros';
    fr[secId][key][k]=(fr[secId][key][k]||0)+1;
  });
  return fr;
}
function franjaDelitoTipoFull(s, lt, grupo){
  var m=CACHED_DELITOS_TIPOS_FULL&&CACHED_DELITOS_TIPOS_FULL[s.id]&&CACHED_DELITOS_TIPOS_FULL[s.id][lt];
  if(!m)return 0;
  var v=0;
  Object.keys(m).forEach(function(k){ if(grupoTipo(k)===grupo)v+=m[k]; });
  return v;
}
function supDelitoTipo(r, grupo){
  var v=0;
  var s=SECTORES.find(function(x){ return x.id===r.sec; });
  (r.turnos||[]).forEach(function(lt){ v+=franjaDelitoTipoFull(s,lt,grupo); });
  return v;
}
function franjaIncFull(s, lt){
  var full=CACHED_FRANJAS_FULL&&CACHED_FRANJAS_FULL[s.id];
  if(full&&lt)return full[lt]||0;
  return franjaInc(s, lt);
}
function supervisorRows(){
  var map={};
  SECTORES.forEach(function(s){
    (s.rendimiento||[]).forEach(function(r){
      var astEntry=(s.supervisores||[]).find(function(p){ return baseName(p.n)===baseName(r.sup); });
      var nm=baseName(r.sup);
      var key=s.id+'|'+nm;
      var partes=turnosSupervisor(s.id,nm);
      if(!map[key])map[key]={sup:nm,sec:s.id,turnos:[],turno:'—',inc:0,delitos:0,partes:partes,ratio:0,ast:astEntry?astEntry.ast:null,
        rutas:r.rutas,reportes:r.reportes,actitud:r.actitud,total:r.total};
      var lt=letterFromName(r.sup);
      if(lt&&map[key].turnos.indexOf(lt)===-1){map[key].turnos.push(lt);map[key].inc+=franjaIncFull(s,lt);map[key].delitos+=franjaDelitosFull(s,lt);}
      if(partes>map[key].partes)map[key].partes=partes;
    });
  });
  var rows=[];
  Object.keys(map).forEach(function(k){ var r=map[k]; r.turno=r.turnos.map(turnoLabel).join('/')||'—'; r.ratio=r.partes>0?Math.round(r.inc/r.partes):0; rows.push(r); });
  rows.sort(function(a,b){ return String(a.sec).localeCompare(String(b.sec)) || String(a.sup).localeCompare(String(b.sup)); });
  return rows;
}
function turnoLabel(t){ return t==='M'?'Mañana':t==='T'?'Tarde':t==='N'?'Noche':'—'; }
function franjaInc(s, turno){
  if(!s||!s.franjas||!s.franjas.length||!turno)return 0;
  var L=turno==='M'?'Mañana':turno==='T'?'Tarde':turno==='N'?'Noche':null;
  var f=L?s.franjas.find(function(x){ return x.l===L; }):null;
  if(f)return f.v;
  var R=turno==='M'?'06–12h':turno==='T'?'12–18h':turno==='N'?'18–24h':null;
  f=R?s.franjas.find(function(x){ return x.l===R; }):null;
  return f?f.v:0;
}
function rendCls(v){ return v>=90?'verde':v>=75?'amarillo':'rojo'; }
function astCls(v){ return v>=95?'verde':v>=85?'amarillo':'rojo'; }

function renderCompSupervisores(){
  var rows=supervisorRows();
  var sectorSel=getSectorData();
  if(sectorSel)rows=rows.filter(function(r){ return r.sec===sectorSel.id; });
  var supSel=(document.getElementById('selSup')||{}).value||'0';
  if(supSel!=='0')rows=rows.filter(function(r){ return baseName(r.sup)===supSel; });
  if(!rows.length){
    ['compSups','compAst','compTurnos'].forEach(destroyChart);
    var tbl=document.getElementById('tbl-comp-supervisores');
    if(tbl)tbl.innerHTML='<tbody><tr><td colspan="11" style="text-align:center;color:var(--g5);">Sin supervisores para los filtros seleccionados.</td></tr></tbody>';
    return;
  }
  var kpiDefs=KPI_DEFS.slice(0,5);
  var tipos=delitosTipoGlobal(10);
  var delitosRows=rows.slice().sort(function(a,b){ return (b.delitos||0)-(a.delitos||0); });
  var incRows=rows.slice().sort(function(a,b){ return b.inc-a.inc; });

  destroyChart('compSups');
  charts['compSups']=new Chart(document.getElementById('chartCompSups'),{
    type:'bar',
    data:{labels:delitosRows.map(function(r){ return r.sup+' ('+r.sec+')'; }),
      datasets:tipos.map(function(t,i){ return {label:t[0],data:delitosRows.map(function(r){ return supDelitoTipo(r,t[0]); }),backgroundColor:SECTOR_COLORS[i%SECTOR_COLORS.length],borderRadius:3}; }),},
    options:{...chartDefaults(),plugins:{legend:{display:true,position:'bottom',labels:{boxWidth:10,font:{size:10}}}},
      scales:{x:{stacked:true,grid:{display:false},ticks:{font:{size:10},maxRotation:45,minRotation:0}},y:{stacked:true,beginAtZero:true,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11}}}}}
  });

  destroyChart('compAst');
  charts['compAst']=new Chart(document.getElementById('chartCompAst'),{
    type:'bar',
    data:{labels:incRows.map(function(r){ return r.sup+' ('+r.sec+')'; }),
      datasets:[{label:'Incidencias',data:incRows.map(function(r){ return r.inc; }),backgroundColor:DS.primary,borderRadius:4}]},
    options:{...chartDefaults(),
      scales:{x:{grid:{display:false},ticks:{font:{size:10},maxRotation:45,minRotation:0}},y:{beginAtZero:true,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11}}}}}
  });

  var scatterRows=rows.filter(function(r){ return r.partes>0; });
  destroyChart('compTurnos');
  charts['compTurnos']=new Chart(document.getElementById('chartCompTurnos'),{
    type:'scatter',
    data:{datasets:[{label:'Supervisores',data:scatterRows.map(function(r){ return {x:r.partes,y:r.inc,sup:r.sup,sec:r.sec,ratio:r.ratio}; }),backgroundColor:DS.primary,pointRadius:5}]},
    options:{...chartDefaults(),
      plugins:{legend:{display:false},tooltip:{callbacks:{label:function(c){ var d=c.raw; return d.sup+' ('+d.sec+'): '+d.partes+' turnos · '+fmtNum(d.inc)+' incidencias · '+fmtNum(d.ratio)+' por turno'; }}}},
      scales:{x:{title:{display:true,text:'Turnos trabajados'},grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:10}}},y:{title:{display:true,text:'Incidencias'},beginAtZero:true,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11}}}}}
  });

  var maxTop=0;
  rows.forEach(function(r){ var s=SECTORES.find(function(x){ return x.id===r.sec; }); var t=s?sectorTopDelito(s):null; if(t&&t.val>maxTop)maxTop=t.val; });
  var thead='<thead><tr><th>#</th><th>Supervisor</th><th>Sector</th><th>Turno</th>'+
    '<th class="num">Incidencias</th><th class="num">Turnos</th><th class="num">Delitos</th>'+
    '<th class="num">Robos Frustr.</th><th class="num">Operativos</th>'+
    '<th class="num">T. Respuesta</th><th>Top Delito</th></tr></thead>';
  var tbody='<tbody>'+rows.map(function(r,idx){
    var s=SECTORES.find(function(x){ return x.id===r.sec; });
    if(!s)return '';
    var st=kpiDefs.map(function(k){ return kpiStatus(k,s); });
    var top=sectorTopDelito(s);
    var topCell=top?('<div class="mini-row"><span class="mini-lbl" title="'+top.name+'">'+top.name+'</span>'+
      '<div class="mini-track"><div class="mini-fill" style="width:'+Math.round(top.val/maxTop*100)+'%"></div></div>'+
      '<span class="mini-val">'+fmtNum(top.val)+'</span></div>'):'—';
    return '<tr><td>'+(idx+1)+'</td><td><strong>'+r.sup+'</strong></td><td>'+r.sec+'</td><td>'+turnoLabel(r.turno)+'</td>'+
      '<td class="num st-'+st[0]+'">'+fmtNum(r.inc)+'</td>'+
      '<td class="num">'+fmtNum(r.partes)+'</td>'+
      '<td class="num">'+fmtNum(r.delitos)+'</td>'+
      '<td class="num st-'+st[1]+'">'+fmtNum(s.robosFrustrados)+'</td>'+
      '<td class="num st-'+st[2]+'">'+fmtNum(s.operativosCount)+'</td>'+
      '<td class="num st-'+respStatus(s.tasaResp)+'">'+(s.tasaResp>0?s.tasaResp.toFixed(1)+' min':'—')+'</td>'+
      '<td>'+topCell+'</td></tr>';
  }).join('')+'</tbody>';
  document.getElementById('tbl-comp-supervisores').innerHTML=thead+tbody;
}

function switchCompTab(tab, el){
  document.querySelectorAll('.tab-btn').forEach(function(b){ b.classList.remove('active'); });
  el.classList.add('active');
  document.querySelectorAll('.comp-tab').forEach(function(t){ t.classList.remove('active'); });
  document.getElementById('comp-'+tab).classList.add('active');
  renderComparativa();
}
function renderComparativa(){
  var panel=document.getElementById('panel-comparativa');
  if(!panel||!panel.classList.contains('active'))return;
  var secciones=document.getElementById('comp-sectores');
  if(secciones&&secciones.classList.contains('active')){
    renderCompSectores();
  }else{
    renderCompSupervisores();
  }
}

function initNavTitles(){
  document.querySelectorAll('.nav-item').forEach(function(n){
    var l=n.querySelector('.nav-label');
    var t=(l?l.textContent:n.textContent).trim();
    if(t){ n.title=t; n.setAttribute('aria-label',t); }
  });
}
function toggleSidebar(){ document.body.classList.toggle('sb-open'); }

function showPanel(id,el){
  document.querySelectorAll('.section-panel').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n=>n.classList.remove('active'));
  document.getElementById('panel-'+id).classList.add('active');
  el.classList.add('active');
  if(window.matchMedia&&window.matchMedia('(pointer: coarse)').matches)document.body.classList.remove('sb-open');
  if(id==='comparativa')renderComparativa();
  if(id==='semaforo'){ renderSemaforo(); renderSemaforoHistorico(); }
  if(id==='metas')renderMetas();
  if(id==='incidencias'||id==='capacitaciones'||id==='operativos')renderNuevasVistas();
  if(id==='incidencias'){
    if(mapaRiesgoInstance)mapaRiesgoInstance.invalidateSize();
    renderZonasRiesgo();
    renderMapaRiesgo();
  }
  if(id==='seguridad'){
    if(mapaRiesgoInstance)mapaRiesgoInstance.invalidateSize();
    renderMapaRiesgo();
  }
}

function normalizarSector(raw){
  return String(raw||'').toLowerCase().trim().replace(/^sector\s*/,'').trim().toUpperCase();
}

function clasificarTurno(turnoRaw){
  var tv=(turnoRaw||'').toUpperCase().trim();
  if(tv.indexOf("MAÑANA")!==-1||tv.indexOf("M")!==-1) return "manana";
  if(tv.indexOf("TARDE")!==-1||tv.indexOf("T")!==-1) return "tarde";
  if(tv.indexOf("NOCHE")!==-1||tv.indexOf("N")!==-1) return "noche";
  return null;
}

function clasificarFranja(turnoRaw){
  var tv=(turnoRaw||'').toUpperCase().trim();
  if(tv.indexOf("MAÑANA")!==-1||tv.indexOf("M")!==-1) return "06–12h";
  if(tv.indexOf("TARDE")!==-1||tv.indexOf("T")!==-1) return "12–18h";
  if(tv.indexOf("NOCHE")!==-1||tv.indexOf("N")!==-1) return "18–24h";
  return "00–06h";
}

function clasificarTipo(tipoRaw){
  var tl=(tipoRaw||'').toLowerCase();
  if(tl.indexOf("robo frustrado")!==-1) return "robosFrustrados";
  if(tl.indexOf("operativo")!==-1) return "operativosCount";
  if(tl.indexOf("coordinacion")!==-1) return "coordVecinalesCount";
  if(tl.indexOf("captura")!==-1) return "capturasCount";
  if(tl.indexOf("patrullaje")!==-1) return "patrullajeCount";
  return null;
}

function processIncidencias(incidencias, jefesConfig, turnoFilter, fStart, fEnd){
  var sd={};
  Object.keys(jefesConfig).forEach(function(id){
    sd[id]={id,nombre:jefesConfig[id].nombre,sector:"Sector "+id,
      initials:jefesConfig[id].initials,
      incidentesRaw:[],comisariasSet:new Set(),
      crimeTypes:{},franjas:{"00–06h":0,"06–12h":0,"12–18h":0,"18–24h":0},
      responseTimes:[],robosFrustrados:0,operativosCount:0,incDelictivas:0,
      operativosConjuntos:0,operativosConjuntosFranjas:{M:0,T:0,N:0,O:0},delitosFranjas:{M:0,T:0,N:0,O:0},
      coordVecinalesCount:0,capturasCount:0,patrullajeCount:0,patrullajeIntegradoCount:0,
      patrullajeExtraordinarioCount:0,serenazgoSinFronterasCount:0,
      patrullajeIntegradoComisarias:{},patrullajeExtraordinarioComisarias:{},coordinacionCapacitacionesCount:0,
      capacitacionesDetalle:{vecinos:0,escolares:0,vigilantes:0}};
  });

  incidencias.forEach(function(row){
    var secId=normalizarSector(row.sector);
    if(!sd[secId])return;
    var s=sd[secId];

    // Date filter
    if(fStart||fEnd){
      var fd=row.fecha_apertura?new Date(row.fecha_apertura):null;
      if(fd&&!isNaN(fd)){
        if(fStart&&fd<new Date(fStart+'T00:00:00'))return;
        if(fEnd&&fd>new Date(fEnd+'T23:59:59'))return;
      }
    }

    // Turno filter
    if(turnoFilter&&clasificarTurno(row.turno)!==turnoFilter)return;

    s.incidentesRaw.push(row.fecha_apertura);
    var tipo=row.tipo||"Otros";
    var subtipo=String(row.subtipo||'').trim().toUpperCase();
    var tipoU=String(tipo).trim().toUpperCase();
    var franjaKey=clasificarFranja(row.turno)==='06–12h'?'M':clasificarFranja(row.turno)==='12–18h'?'T':clasificarFranja(row.turno)==='18–24h'?'N':'O';

    if(String(row.sub_clasificacion||'').toLowerCase().trim()==='delitos'){
      s.incDelictivas++;
      s.delitosFranjas[franjaKey]++;
      var tipoDelito=subtipo?tipo+' - '+subtipo:tipo;
      s.crimeTypes[tipoDelito]=(s.crimeTypes[tipoDelito]||0)+1;
    }

    var subT=clasificarTipo(tipo);
    if(subT)s[subT]++;
    var esExtraordinarioOperativo=tipoU.indexOf("OPERATIVO")!==-1&&subtipo==="CONJUNTO PNP (EXTRAORDINARIO)";
    var comisaria=String(row.cia||'').trim()||'Sin comisaría';
    if(tipoU.indexOf("OPERATIVO")!==-1&&subtipo==="SERENAZGO SIN FRONTERAS")s.serenazgoSinFronterasCount++;
    if(esExtraordinarioOperativo){
      s.patrullajeCount++;
      s.patrullajeExtraordinarioCount++;
      s.patrullajeExtraordinarioComisarias[comisaria]=(s.patrullajeExtraordinarioComisarias[comisaria]||0)+1;
    }else if(tipoU==="PATRULLAJE INDIVIDUALIZADO PNP"&&subtipo==="EXTRAORDINARIO"){
      s.patrullajeExtraordinarioCount++;
      s.patrullajeExtraordinarioComisarias[comisaria]=(s.patrullajeExtraordinarioComisarias[comisaria]||0)+1;
    }
    if(tipoU==="PATRULLAJE INTEGRADO PNP"){
      s.patrullajeIntegradoCount++;
      s.patrullajeIntegradoComisarias[comisaria]=(s.patrullajeIntegradoComisarias[comisaria]||0)+1;
    }
    if(tipoU.indexOf("OPERATIVO")!==-1 &&
       ["CONJUNTO PNP (EXTRAORDINARIO)","CONJUNTO PNP (CIA-INTEGRADO)","RONDAS MIXTAS (MUNICIPIO, VECINOS, PNP)"].indexOf(subtipo)!==-1){
      s.operativosConjuntos++;
      s.operativosConjuntosFranjas[franjaKey]++;
    }
    if(tipoU==="COORDINACION VECINAL"){
      var capKey=subtipo==='CAPACITACIONES VECINOS'?'vecinos':subtipo==='CAPACITACION ESCOLARES'?'escolares':subtipo==='CAPACITACIONES VIGILANTES'?'vigilantes':null;
      if(capKey){
        s.coordinacionCapacitacionesCount++;
        s.capacitacionesDetalle[capKey]++;
      }
    }

    if(row.cia)s.comisariasSet.add(String(row.cia).trim());

    s.franjas[clasificarFranja(row.turno)]++;

    var tVal=parseFloat(row.time_minimo);
    if(!isNaN(tVal)&&tVal>0 && String(row.sub_clasificacion||'').toLowerCase().trim()==='delitos')s.responseTimes.push(tVal);
  });

  return Object.keys(sd).map(function(id){
    var s=sd[id];
    var incTotal=s.incidentesRaw.length;
    var tasaResp=s.responseTimes.length>0
      ?Math.round((s.responseTimes.reduce(function(a,b){return a+b;},0)/s.responseTimes.length)*10)/10:null;
    var comisarias=s.comisariasSet.size>0?Array.from(s.comisariasSet):[];
    var tdo={};
    Object.keys(s.crimeTypes).sort(function(a,b){return s.crimeTypes[b]-s.crimeTypes[a];}).slice(0,5).forEach(function(k){tdo[k]=s.crimeTypes[k];});
    if(Object.keys(tdo).length===0&&incTotal>0)tdo["Otros"]=incTotal;
    return{
      id,nombre:s.nombre,sector:s.sector,initials:s.initials,
      incTotal,incDelictivas:s.incDelictivas,tasaResp,comisarias,
      franjas:[{l:"00–06h",v:s.franjas["00–06h"],c:"#003D6B"},{l:"06–12h",v:s.franjas["06–12h"],c:"#27AE60"},{l:"12–18h",v:s.franjas["12–18h"],c:"#F5A623"},{l:"18–24h",v:s.franjas["18–24h"],c:"#E03E3E"}],
      tiposDelito:tdo,
      frustrados:s.robosFrustrados,robosFrustrados:s.robosFrustrados,
      operativosCount:s.operativosCount,operativosConjuntos:s.operativosConjuntos,
      operativosConjuntosFranjas:[
        {l:'Mañana',v:s.operativosConjuntosFranjas.M},
        {l:'Tarde',v:s.operativosConjuntosFranjas.T},
        {l:'Noche',v:s.operativosConjuntosFranjas.N}
      ],
      franjasDelitos:[
        {l:'Mañana',v:s.delitosFranjas.M},
        {l:'Tarde',v:s.delitosFranjas.T},
        {l:'Noche',v:s.delitosFranjas.N}
      ],
      coordVecinales:s.coordVecinalesCount,
      capturas:s.capturasCount,patrullajeCount:s.patrullajeCount,
      patrullajeExtraordinario:s.patrullajeExtraordinarioCount,
      serenazgoSinFronteras:s.serenazgoSinFronterasCount,
      patrullajeIntegradoCount:s.patrullajeIntegradoCount,
      patrullajeIntegradoComisarias:s.patrullajeIntegradoComisarias,
      patrullajeExtraordinarioComisarias:s.patrullajeExtraordinarioComisarias,
      coordinacionCapacitacionesCount:s.coordinacionCapacitacionesCount,
      capacitacionesDetalle:s.capacitacionesDetalle,
      supervisores:[],rendimiento:[]
    };
  });
}

function normalizeSecId(v){
  return String(v||'').toLowerCase().replace("sector","").trim().toUpperCase();
}
function buildSupervisores(sectores, supList){
  var bySector={};
  supList.forEach(function(s){
    var sn=normalizeSecId(s.sector);
    if(!bySector[sn])bySector[sn]=[];
    bySector[sn].push(s);
  });
  sectores.forEach(function(sec){
    var entries=bySector[normalizeSecId(sec.id)]||[];
    if(entries.length===0)return;
    var newSups=[];
    ["M","T","N"].forEach(function(tk){
      var match=null;
      for(var ei=0;ei<entries.length;ei++){
        var et=entries[ei].turno||'';
        if(et.indexOf(tk)!==-1){match=entries[ei];break;}
      }
      if(!match)return;
      var partesAvg=Math.round((match.partes/match.count)*22);
      var ast=Math.min(100,Math.max(60,partesAvg));
      newSups.push({n:match.supervisor+" ("+tk+")",ast:ast});
    });
    if(newSups.length>0){
      sec.supervisores=newSups;
      sec.rendimiento=newSups.map(function(p){return{
        sup:p.n,rutas:Math.min(100,Math.max(60,Math.round(p.ast*0.95))),
        reportes:Math.min(100,Math.max(60,Math.round(p.ast*0.90))),
        actitud:Math.min(100,Math.max(60,Math.round(p.ast*0.85))),
        total:Math.round((p.ast*0.95+p.ast*0.90+p.ast*0.85)/3)
      };});
    }
  });
}

function renderMapaRiesgo(){
  var el=document.getElementById('mapa-riesgo');
  if(!el||!window.L||!L.heatLayer)return;
  if(!el.clientWidth)return;
  if(!mapaRiesgoInstance){
    mapaRiesgoInstance=L.map(el,{scrollWheelZoom:false}).setView([-12.1389,-77.0227],13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,attribution:'© OpenStreetMap'}).addTo(mapaRiesgoInstance);
  }
  if(heatLayerRiesgo){ mapaRiesgoInstance.removeLayer(heatLayerRiesgo); heatLayerRiesgo=null; }
  var s=getSectorData();
  var zonas=(CACHED_PUNTOS_RIESGO||[]).filter(function(p){ return !s||p.sector===s.id; });
  var leyenda=document.getElementById('leyenda-riesgo');
  if(leyenda)leyenda.style.display=zonas.length?'flex':'none';
  if(!zonas.length){
    mapaRiesgoInstance.setView([-12.1389,-77.0227],13);
    return;
  }
  var maxC=Math.max.apply(null,zonas.map(function(p){ return p.cnt||0; }))||1;
  heatLayerRiesgo=L.heatLayer(zonas.map(function(p){ return [p.lat,p.lng,Math.max(.25,Math.sqrt((p.cnt||0)/maxC))]; }),{
    radius:30,blur:15,maxZoom:13,minOpacity:.4,
    gradient:{.2:DS.secondary,.45:DS.accent,.75:DS.danger,1:'#B71C1C'}
  }).addTo(mapaRiesgoInstance);
  mapaRiesgoInstance.fitBounds(L.latLngBounds(zonas.map(function(p){ return [p.lat,p.lng]; })),{padding:[20,20]});
}

function loadPuntosRiesgo(){
  if(!supabaseClient)return;
  var fStart=document.getElementById('fechaInicio').value||null;
  var fEnd=document.getElementById('fechaFin').value||null;
  var turno=document.getElementById('selTurno').value||null;
  supabaseClient.rpc('get_puntos_riesgo',{p_fecha_inicio:fStart,p_fecha_fin:fEnd,p_turno_filter:turno,p_limite:200}).then(function(res){
    CACHED_PUNTOS_RIESGO=res.data||[];
    renderZonasRiesgo();
    renderMapaRiesgo();
    renderMetas();
    renderComparativa();
  });
}
function renderZonasRiesgo(){
  var el=document.getElementById('tbl-zonas-riesgo');
  if(!el)return;
  var rows=CACHED_PUNTOS_RIESGO||[];
  var thead='<thead><tr><th>#</th><th>Sector</th><th>Tipo</th><th class="num">Casos</th></tr></thead>';
  var tbody='<tbody>'+rows.slice(0,20).map(function(p,i){
    return '<tr><td>'+(i+1)+'</td><td><strong>'+p.sector+'</strong></td><td>'+p.tipo+'</td>'+
      '<td class="num st-rojo">'+fmtNum(p.cnt)+'</td></tr>';
  }).join('')+'</tbody>';
  el.innerHTML=thead+tbody+(rows.length>20?'<tfoot><tr><td colspan="4">Se muestran las 20 zonas con más casos de '+fmtNum(rows.length)+' registradas.</td></tr></tfoot>':'');
}

const INDICADORES_METAS=[
  {l:'1 · Incidencia delictiva',f:function(s){ return s.incDelictivas||0; }},
  {l:'2 · Puntos de riesgo',f:function(s){ return (CACHED_PUNTOS_RIESGO||[]).filter(function(p){ return p.sector===s.id; }).reduce(function(a,p){ return a+(p.cnt||0); },0); }},
  {l:'3 · Capacitaciones',f:function(s){ return s.coordinacionCapacitacionesCount||0; }},
  {l:'4 · Operativos conjuntos',f:function(s){ return s.operativosConjuntos||0; }},
  {l:'5 · Patrullaje integrado',f:function(s){ return s.patrullajeIntegradoCount||0; }},
  {l:'6 · Metas operativas',f:function(s){ return s.rendimiento&&s.rendimiento.length?Math.round(s.rendimiento.reduce(function(a,r){ return a+(r.total||0); },0)/s.rendimiento.length):0; }}
];
function metaFor(ind,secId){
  var aliases=[ind];
  if(ind==='3 · Capacitaciones')aliases.push('3 · Prevención y participación');
  var match=function(m,sector){ return aliases.indexOf(m.indicador)>=0&&m.sector===sector; };
  var espec=(METAS||[]).find(function(m){ return match(m,secId); });
  if(espec)return espec;
  return (METAS||[]).find(function(m){ return match(m,'TODOS'); })||null;
}
function loadMetas(){
  if(!supabaseClient)return;
  var periodo=(document.getElementById('selPeriodoMetas')||{}).value||'2026';
  supabaseClient.rpc('get_cumplimiento_metas',{p_periodo:periodo}).then(function(res){
    METAS=res.data||[];
    renderMetas();
  });
}
function renderMetas(){
  var el=document.getElementById('tbl-metas');
  if(!el)return;
  var secs=sectoresSorted();
  var head='<thead><tr><th>Indicador</th>'+secs.map(function(s){ return '<th class="num">'+s.id+'</th>'; }).join('')+'</tr></thead>';
  var body='<tbody>'+INDICADORES_METAS.map(function(ind){
    return '<tr><td><strong>'+ind.l+'</strong></td>'+secs.map(function(s){
      var v=ind.f(s), m=metaFor(ind.l,s.id);
      var pct=(m&&Number(m.meta)>0)?Math.round(v/Number(m.meta)*100):null;
      var cls=pct===null?'':pct>=100?'verde':pct>=80?'amarillo':'rojo';
      return '<td class="num '+(cls?'st-'+cls:'')+'" title="'+(m?'Meta '+fmtNum(Number(m.meta)):'Sin meta registrada')+'">'+
        fmtNum(v)+(m?' / '+fmtNum(Number(m.meta))+' ('+pct+'%)':' <span style="color:var(--g5);">Sin meta</span>')+'</td>';
    }).join('')+'</tr>';
  }).join('')+'</tbody>';
  el.innerHTML=head+body;
}

/* ── SEMÁFORO COMPARATIVO ── */
const SEMAFORO_DEFS=[
  {key:'incDelictivas',l:'Incidencia delictiva',lower:true},
  {key:'puntosRiesgo',l:'Puntos de riesgo',lower:true},
  {key:'prevencion',l:'Capacitaciones',lower:false},
  {key:'operativosConjuntos',l:'Operativos conjuntos',lower:false},
  {key:'patrullajeIntegrado',l:'Patrullaje integrado',lower:false}
];
function semaforoStatus(values, v, lower){
  if(v===null||v===undefined||isNaN(v))return '';
  var sorted=values.filter(function(x){ return x!==null&&x!==undefined&&!isNaN(x); }).sort(function(a,b){ return a-b; });
  var n=sorted.length;
  if(!n)return '';
  var lo=sorted[Math.floor(n/3)];
  var hi=sorted[Math.ceil(2*n/3)-1];
  if(lower){
    if(v<=lo)return 'verde';
    if(v<=hi)return 'amarillo';
    return 'rojo';
  }
  if(v>=hi)return 'verde';
  if(v>=lo)return 'amarillo';
  return 'rojo';
}
function statusColor(st){
  return st==='verde'?DS.success:st==='amarillo'?DS.warning:st==='rojo'?DS.danger:DS.g3;
}
function statusPointStyle(st){
  return st==='verde'?'circle':st==='amarillo'?'triangle':st==='rojo'?'rectRot':'circle';
}
function formatMonthLabel(value){
  var parts=String(value).slice(0,10).split('-');
  var date=new Date(Number(parts[0]),Number(parts[1])-1,1);
  return date.toLocaleDateString('es-PE',{month:'short',year:'2-digit'});
}
function ultimoMesCompleto(){
  var d=new Date();
  d.setDate(1);
  d.setMonth(d.getMonth()-1);
  return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2);
}
function mesesDisponibles(){
  var set={};
  Object.keys(HISTORICO_SECTORES).forEach(function(id){
    Object.keys(HISTORICO_SECTORES[id]||{}).forEach(function(m){ set[m]=true; });
  });
  return Object.keys(set).sort();
}
function actualizarSelectMes(){
  var sel=document.getElementById('semaMes');
  if(!sel)return;
  var meses=mesesDisponibles();
  var cur=sel.value;
  var def=ultimoMesCompleto();
  var want=(cur&&meses.indexOf(cur)>=0)?cur:(meses.indexOf(def)>=0?def:meses[meses.length-1]||'');
  sel.innerHTML=meses.map(function(m){ return '<option value="'+m+'">'+formatMonthLabel(m)+'</option>'; }).join('');
  sel.value=want;
}
function ensureHistorico(){
  if(!SECTORES.length||!supabaseClient)return false;
  var turno=(document.getElementById('selTurno')||{}).value||'';
  var key=turno+'|'+SECTORES.map(function(s){ return s.id; }).join(',');
  if(HISTORICO_KEY===key&&HISTORICO_ESTADO==='ok')return true;
  if(HISTORICO_PENDIENTE_KEY!==key)cargarHistoricoSectores(key);
  return false;
}
function cargarHistoricoSectores(key){
  HISTORICO_ESTADO='cargando';
  HISTORICO_PENDIENTE_KEY=key;
  var turno=(document.getElementById('selTurno')||{}).value||null;
  var ids=SECTORES.map(function(s){ return s.id; });
  Promise.all(ids.map(function(id){
    return supabaseClient.rpc('get_dashboard_monthly_history',{
      p_fecha_inicio:null,p_fecha_fin:null,p_sector:id,p_turno_filter:turno
    }).then(function(res){ return {id:id,rows:res.error?[]:(res.data||[])}; });
  })).then(function(results){
    if(HISTORICO_PENDIENTE_KEY!==key)return;
    var map={};
    results.forEach(function(r){
      map[r.id]={};
      r.rows.forEach(function(m){
        var mes=String(m.mes||'').slice(0,7);
        if(!mes)return;
        map[r.id][mes]={
          incDelictivas:Number(m.delitos)||0,
          puntosRiesgo:Number(m.puntos_riesgo)||0,
          prevencion:Number(m.capacitaciones)||0,
          operativosConjuntos:Number(m.operativos_conjuntos)||0,
          patrullajeIntegrado:Number(m.patrullaje_integrado)||0
        };
      });
    });
    HISTORICO_SECTORES=map;
    HISTORICO_KEY=key;
    HISTORICO_ESTADO='ok';
    renderSemaforo();
    renderSemaforoHistorico();
  }).catch(function(e){
    if(HISTORICO_PENDIENTE_KEY!==key)return;
    HISTORICO_ESTADO='error';
    console.warn('Histórico semáforo:',e.message||e);
    renderSemaforo();
    renderSemaforoHistorico();
  });
}
function semaforoRows(mes){
  return sectoresSorted().map(function(s){
    var m=(HISTORICO_SECTORES[s.id]||{})[mes]||{};
    return {
      id:s.id,nombre:s.nombre,
      incDelictivas:Number(m.incDelictivas)||0,
      puntosRiesgo:Number(m.puntosRiesgo)||0,
      prevencion:Number(m.prevencion)||0,
      operativosConjuntos:Number(m.operativosConjuntos)||0,
      patrullajeIntegrado:Number(m.patrullajeIntegrado)||0
    };
  });
}
function renderSemaforo(){
  if(!SECTORES.length)return;
  var panel=document.getElementById('panel-semaforo');
  if(panel&&!panel.classList.contains('active'))return;
  var ready=ensureHistorico();
  if(ready)actualizarSelectMes();
  var mes=(document.getElementById('semaMes')||{}).value||'';
  var rows=(ready&&mes)?semaforoRows(mes):[];
  SEMAFORO_DEFS.forEach(function(ind,idx){
    var el=document.getElementById('chartSemaforo'+idx);
    if(!el)return;
    var key='semaforo'+idx;
    destroyChart(key);
    var countsEl=document.getElementById('semaforo-counts-'+idx);
    if(!ready||!rows.length){
      var msg=!ready?'Cargando histórico…':'Sin datos para el mes';
      if(countsEl)countsEl.innerHTML='<span class="sema-empty">'+msg+'</span>';
      return;
    }
    var vals=rows.map(function(r){ return r[ind.key]; });
    var counts={verde:0,amarillo:0,rojo:0};
    var colors=rows.map(function(r){
      var st=semaforoStatus(vals,r[ind.key],ind.lower);
      if(counts[st]!==undefined)counts[st]++;
      return statusColor(st);
    });
    if(countsEl)countsEl.innerHTML='<span class="kpi-pill verde">'+counts.verde+' verde</span>'+
      '<span class="kpi-pill amarillo">'+counts.amarillo+' medio</span>'+
      '<span class="kpi-pill rojo">'+counts.rojo+' rojo</span>';
    charts[key]=new Chart(el,{
      type:'bar',
      data:{labels:rows.map(function(r){ return r.id; }),
        datasets:[{label:ind.l,data:rows.map(function(r){ return r[ind.key]; }),backgroundColor:colors,borderRadius:4}]},
      options:{...chartDefaults(),indexAxis:'y',
        scales:{x:{beginAtZero:true,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11},color:DS.g7}},
                y:{grid:{display:false},ticks:{font:{size:12},color:DS.g7,autoSkip:false}}}}
    });
  });

  var elProm=document.getElementById('semaforoPromedio');
  if(!elProm)return;
  if(!ready||!rows.length){
    elProm.innerHTML='<span class="sema-empty">Cargando histórico…</span>';
    return;
  }
  var promedios=rows.map(function(r){
    var counts={verde:0,amarillo:0,rojo:0};
    SEMAFORO_DEFS.forEach(function(ind){
      var vals=rows.map(function(x){ return x[ind.key]; });
      var st=semaforoStatus(vals,r[ind.key],ind.lower);
      if(counts[st]!==undefined)counts[st]++;
    });
    var n=counts.verde+counts.amarillo+counts.rojo;
    return {id:r.id,score:n?Math.round((counts.verde*100+counts.amarillo*50)/n):null,counts:counts};
  });
  var scores=promedios.filter(function(p){ return p.score!==null; }).map(function(p){ return p.score; });
  elProm.innerHTML=promedios.slice().sort(function(a,b){
    return (b.score===null?-1:b.score)-(a.score===null?-1:a.score);
  }).map(function(d){
    var st=d.score===null?'':semaforoStatus(scores,d.score,false);
    var color=statusColor(st);
    var val=d.score===null?0:d.score;
    return '<div class="sema-gauge" title="Sector '+d.id+': '+(d.score===null?'sin datos':d.score+'%')+' · Verde '+d.counts.verde+', medio '+d.counts.amarillo+', rojo '+d.counts.rojo+'">'+
      '<svg viewBox="0 0 64 64" aria-hidden="true">'+
        '<circle cx="32" cy="32" r="26" fill="none" stroke="#E6EEF5" stroke-width="7"></circle>'+
        '<circle cx="32" cy="32" r="26" fill="none" stroke="'+color+'" stroke-width="7" stroke-linecap="round" pathLength="100" stroke-dasharray="'+val+' 100" transform="rotate(-90 32 32)"></circle>'+
        '<text x="32" y="37" text-anchor="middle" font-size="14" font-weight="700" fill="'+DS.g7+'">'+(d.score===null?'—':d.score)+'</text>'+
      '</svg>'+
      '<span class="sema-gauge-label">'+d.id+'</span>'+
      '<span class="sema-gauge-sub">'+
        '<span class="sg-item"><span class="dot verde"></span>'+d.counts.verde+'</span>'+
        '<span class="sg-item"><span class="dot amarillo"></span>'+d.counts.amarillo+'</span>'+
        '<span class="sg-item"><span class="dot rojo"></span>'+d.counts.rojo+'</span>'+
      '</span>'+
    '</div>';
  }).join('');
}
function actualizarSelectSectorHist(){
  var sel=document.getElementById('semaSectorHist');
  if(!sel)return;
  var secs=sectoresSorted();
  var cur=sel.value;
  var jefe=(document.getElementById('selJefe')||{}).value;
  var want=(cur&&secs.some(function(s){ return s.id===cur; }))?cur:(jefe&&jefe!=='0'&&secs.some(function(s){ return s.id===jefe; })?jefe:(secs[0]?secs[0].id:''));
  sel.innerHTML=secs.map(function(s){ return '<option value="'+s.id+'">'+s.id+' — '+s.nombre+'</option>'; }).join('');
  sel.value=want;
}
function renderSemaforoHistorico(){
  var panel=document.getElementById('panel-semaforo');
  if(panel&&!panel.classList.contains('active'))return;
  actualizarSelectSectorHist();
  var sel=document.getElementById('semaSectorHist');
  var secId=sel?sel.value:'';
  var meses=mesesDisponibles();
  SEMAFORO_DEFS.forEach(function(ind,idx){
    var el=document.getElementById('chartHistSema'+idx);
    if(!el)return;
    var key='histSema'+idx;
    destroyChart(key);
    if(HISTORICO_ESTADO!=='ok'||!secId||!meses.length)return;
    var values=[],statuses=[];
    meses.forEach(function(m){
      var val=Number(((HISTORICO_SECTORES[secId]||{})[m]||{})[ind.key])||0;
      values.push(val);
      var vals=sectoresSorted().map(function(s){ return Number((((HISTORICO_SECTORES[s.id]||{})[m]||{})[ind.key]))||0; });
      statuses.push(semaforoStatus(vals,val,ind.lower));
    });
    charts[key]=new Chart(el,{
      type:'line',
      data:{labels:meses.map(formatMonthLabel),
        datasets:[{label:ind.l,data:values,borderColor:DS.primary,backgroundColor:'rgba(0,94,165,.08)',
          pointBackgroundColor:statuses.map(statusColor),pointBorderColor:'#fff',pointStyle:statuses.map(statusPointStyle),pointRadius:5,pointHoverRadius:7,
          tension:.3,fill:true}]},
      options:{...chartDefaults(),
        scales:{x:{grid:{display:false},ticks:{font:{size:11},color:DS.g7}},y:{beginAtZero:true,grid:{color:'rgba(0,0,0,.05)'},ticks:{font:{size:11},color:DS.g7}}}}
    });
  });
}

function finishLoad(incidencias, jefesConfig, supRows, turnoFilter, fStart, fEnd){
  SECTORES=processIncidencias(incidencias,jefesConfig,turnoFilter,fStart,fEnd);
  buildSupervisores(SECTORES,supRows||[]);
  computeThresholds();
  document.getElementById('loading-overlay').style.display='none';
  updateDash();
  loadPuntosRiesgo();
  loadMetas();
  lucide.createIcons();
}

function loadData(turnoFilter){
  document.getElementById('loading-overlay').style.display='flex';

  var pSupabase = fetchAllSupabase('incidencias', '*').then(function(data){
    CACHED_INCIDENCIAS=data;
    detectarRangoFechas();
    return data;
  });

  var pJefes = supabaseClient.from('jefes_area').select('*').then(function(res){
    if(res.error)throw new Error('Error Supabase jefes: '+res.error.message);
    var jc={};
    res.data.forEach(function(j){
      var words=j.nombre.split(/\s+/).filter(function(w){return w.length>0;});
      var ini=words.length>0?words[0][0].toUpperCase():'';
      if(words.length>1)ini+=words[1][0].toUpperCase();
      if(!ini)ini=j.sector;
      jc[j.sector]={nombre:j.nombre,initials:ini};
    });
    CACHED_JEFES=jc;
    return jc;
  });

  Promise.all([pSupabase,pJefes]).then(async function(results){
    var incidencias=results[0];
    var jefesConfig=results[1];
    CACHED_FRANJAS_FULL=franjasTurnosFull(incidencias,
      document.getElementById('fechaInicio').value,
      document.getElementById('fechaFin').value);
    CACHED_DELITOS_FULL=franjasDelitosFull(incidencias,
      document.getElementById('fechaInicio').value,
      document.getElementById('fechaFin').value);
    CACHED_DELITOS_TIPOS_FULL=franjasDelitosTiposFull(incidencias,
      document.getElementById('fechaInicio').value,
      document.getElementById('fechaFin').value);
    const rows = await fetchSheetData();
    const supData = buildSupervisoresFromSheet(rows);
    if(supData){
      CACHED_SUPERVISORS = sheetMapToSupervisorRows(supData);
      CACHED_TURNOS = sheetMapToTurnos(supData);
      applySheetData(supData);
    } else {
      CACHED_SUPERVISORS = [];
      CACHED_TURNOS = [];
    }
    finishLoad(incidencias,jefesConfig,CACHED_SUPERVISORS,turnoFilter,
      document.getElementById('fechaInicio').value,
      document.getElementById('fechaFin').value);

  }).catch(function(err){
    alert(err.message||'Error al cargar datos');
    document.getElementById('loading-overlay').style.display='none';
  });
}

function onTurnoChange(){
  var turno=document.getElementById('selTurno').value;
  // Re-process locally from cached data with new turno filter
  if(CACHED_INCIDENCIAS.length>0&&Object.keys(CACHED_JEFES).length>0){
    CACHED_FRANJAS_FULL=franjasTurnosFull(CACHED_INCIDENCIAS,
      document.getElementById('fechaInicio').value,
      document.getElementById('fechaFin').value);
    CACHED_DELITOS_FULL=franjasDelitosFull(CACHED_INCIDENCIAS,
      document.getElementById('fechaInicio').value,
      document.getElementById('fechaFin').value);
    CACHED_DELITOS_TIPOS_FULL=franjasDelitosTiposFull(CACHED_INCIDENCIAS,
      document.getElementById('fechaInicio').value,
      document.getElementById('fechaFin').value);
    SECTORES=processIncidencias(CACHED_INCIDENCIAS,CACHED_JEFES,turno,
      document.getElementById('fechaInicio').value,
      document.getElementById('fechaFin').value);
    buildSupervisores(SECTORES,CACHED_SUPERVISORS);
    updateDash();
    loadPuntosRiesgo();
  }else{
    loadData(turno);
  }
}

function aplicarRangoFechas(min,max){
  if(!min||!max)return;
  DATA_MAX_DATE=max;
  ['fechaInicio','fechaFin'].forEach(function(id){
    var el=document.getElementById(id);
    if(!el)return;
    el.min=min;
    el.max=max;
    if(!el.value)el.value=id==='fechaInicio'?min:max;
    else if(el.value<min)el.value=min;
    else if(el.value>max)el.value=max;
    el.title='Datos disponibles: '+min+' a '+max;
  });
}

function detectarRangoFechas(){
  var min=null,max=null;
  (CACHED_INCIDENCIAS||[]).forEach(function(r){
    var f=r.fecha_apertura?String(r.fecha_apertura).slice(0,10):null;
    if(!f)return;
    if(!min||f<min)min=f;
    if(!max||f>max)max=f;
  });
  aplicarRangoFechas(min,max);
}

function onFechaChange(){
  // Re-process locally from cached data with new date range
  if(CACHED_INCIDENCIAS.length>0&&Object.keys(CACHED_JEFES).length>0){
    var turno=document.getElementById('selTurno').value;
    CACHED_FRANJAS_FULL=franjasTurnosFull(CACHED_INCIDENCIAS,
      document.getElementById('fechaInicio').value,
      document.getElementById('fechaFin').value);
    CACHED_DELITOS_FULL=franjasDelitosFull(CACHED_INCIDENCIAS,
      document.getElementById('fechaInicio').value,
      document.getElementById('fechaFin').value);
    CACHED_DELITOS_TIPOS_FULL=franjasDelitosTiposFull(CACHED_INCIDENCIAS,
      document.getElementById('fechaInicio').value,
      document.getElementById('fechaFin').value);
    SECTORES=processIncidencias(CACHED_INCIDENCIAS,CACHED_JEFES,turno,
      document.getElementById('fechaInicio').value,
      document.getElementById('fechaFin').value);
    buildSupervisores(SECTORES,CACHED_SUPERVISORS);
    updateDash();
    loadPuntosRiesgo();
  }
}

window.addEventListener('load',function(){
  initNavTitles();
  loadData('');
});
