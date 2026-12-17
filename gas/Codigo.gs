const SUPABASE_URL = 'https://iotxurynamixapftjwze.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlvdHh1cnluYW1peGFwZnRqd3plIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIyNTc1MDYsImV4cCI6MjA5NzgzMzUwNn0.-SDfDO5vrebHnc7B2E77tbnl5nKnpM2ub2pBoSQGPOQ';

function doGet(e) {
  var template = HtmlService.createTemplateFromFile('Index');
  template.quadrantsGeoJson = getQuadrantsGeoJSONForClient();
  return template.evaluate()
      .setTitle('Dashboard C4 · Evaluación Jefes y Supervisores · MSS')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function getQuadrantsGeoJSONForClient() {
  var geojson = JSON.parse(QUADRANTS_GEOJSON);
  return JSON.stringify({
    type: geojson.type,
    features: geojson.features.map(function(feature) {
      var description = feature.properties.description.value;
      var sectorMatch = description.match(/<td>SECTOR<\/td>\s*<td>([^<]+)<\/td>/i);
      if (!sectorMatch) throw new Error('No se pudo identificar el sector del cuadrante ' + feature.properties.name);
      var sector = sectorMatch[1].trim().toUpperCase();
      if (sector === '9A' || sector === '9B') sector = '9';
      return {
        type: feature.type,
        geometry: feature.geometry,
        properties: { name: feature.properties.name, sector: sector }
      };
    })
  });
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function supFetch(path) {
  var url = SUPABASE_URL + '/rest/v1/' + path;
  // Add limit para evitar el default ~1000 filas de Supabase REST
  if (url.indexOf('limit=') === -1) url += (url.indexOf('?') === -1 ? '?' : '&') + 'limit=1000000';
  var options = {
    method: 'GET',
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': 'Bearer ' + SUPABASE_ANON_KEY,
      'Content-Type': 'application/json'
    },
    muteHttpExceptions: true
  };
  var resp = UrlFetchApp.fetch(url, options);
  var code = resp.getResponseCode();
  var body = resp.getContentText();
  if (code !== 200) throw new Error('Supabase ' + code + ': ' + body.slice(0, 500));
  return JSON.parse(body);
}

function getJefes() {
  return supFetch('jefes_area?select=*');
}

function getSupervisoresData() {
  const SUP_SPREADSHEET_ID = "1aGLYGiowhtvIzioo5zZF3rl-fnP6kBUg0ecYXrJr1-g";
  try {
    var supSs = SpreadsheetApp.openById(SUP_SPREADSHEET_ID);
    var supSheet = supSs.getSheetByName("2026");
    if (!supSheet) return { error: "No se encontró la hoja '2026'." };
    var allRows = supSheet.getDataRange().getValues();
    if (allRows.length <= 1) return { error: "Sin datos." };
    var headers = allRows[0].map(function(h) { return String(h).trim().toUpperCase(); });
    var sSector = headers.indexOf("SECTOR");
    var sTurno = headers.indexOf("TURNO");
    var sSupervisor = headers.indexOf("SUPERVISOR");
    var sPartes = headers.indexOf("CANTPARTES");
    if (sSector < 0 || sSupervisor < 0) return { error: "No se encontraron SECTOR y/o SUPERVISOR." };
    var agg = {};
    for (var si = 1; si < allRows.length; si++) {
      var sr = allRows[si];
      var sector = String(sr[sSector]).toLowerCase().replace("sector","").trim().toUpperCase();
      var turno = sTurno >= 0 ? String(sr[sTurno]).trim().toUpperCase() : "";
      var supName = sSupervisor >= 0 ? String(sr[sSupervisor]).trim() : "";
      var partes = sPartes >= 0 ? (parseInt(sr[sPartes]) || 0) : 0;
      if (!sector || !supName) continue;
      if (!agg[sector]) agg[sector] = {};
      if (!agg[sector][turno]) agg[sector][turno] = {};
      if (!agg[sector][turno][supName]) agg[sector][turno][supName] = { sum: 0, count: 0 };
      agg[sector][turno][supName].sum += partes;
      agg[sector][turno][supName].count++;
    }
    var supervisores = [];
    Object.keys(agg).forEach(function(secId) {
      var turnos = agg[secId];
      Object.keys(turnos).forEach(function(turnoName) {
        var sups = turnos[turnoName];
        var bestName = "", bestSum = 0;
        Object.keys(sups).forEach(function(nm) {
          if (sups[nm].sum > bestSum) { bestSum = sups[nm].sum; bestName = nm; }
        });
        if (bestName) {
          var d = sups[bestName];
          supervisores.push({ sector: secId, turno: turnoName, supervisor: bestName, partes: bestSum, count: d.count });
        }
      });
    });
    return { supervisores: supervisores };
  } catch (error) {
    return { error: error.toString() };
  }
}

function getSupervisoresDetalle() {
  const SUP_SPREADSHEET_ID = "1aGLYGiowhtvIzioo5zZF3rl-fnP6kBUg0ecYXrJr1-g";
  try {
    var supSs = SpreadsheetApp.openById(SUP_SPREADSHEET_ID);
    var supSheet = supSs.getSheetByName("2026");
    if (!supSheet) return [];
    var allRows = supSheet.getDataRange().getValues();
    if (allRows.length <= 1) return [];
    var headers = allRows[0].map(function(h) { return String(h).trim().toUpperCase(); });
    var sSector = headers.indexOf("SECTOR");
    var sTurno = headers.indexOf("TURNO");
    var sSupervisor = headers.indexOf("SUPERVISOR");
    if (sSector < 0 || sSupervisor < 0) return [];
    var agg = {};
    for (var si = 1; si < allRows.length; si++) {
      var sr = allRows[si];
      var sector = String(sr[sSector]).toLowerCase().replace("sector","").trim().toUpperCase();
      var turno = sTurno >= 0 ? String(sr[sTurno]).trim().toUpperCase() : "";
      var supName = sSupervisor >= 0 ? String(sr[sSupervisor]).trim() : "";
      if (!sector || !supName) continue;
      var letter = turno.indexOf("M") !== -1 ? "M" : turno.indexOf("T") !== -1 ? "T" : turno.indexOf("N") !== -1 ? "N" : null;
      if (!letter) continue;
      var key = sector + "|" + letter + "|" + supName;
      agg[key] = (agg[key] || 0) + 1;
    }
    var out = [];
    Object.keys(agg).forEach(function(key) {
      var parts = key.split("|");
      out.push({ sector: parts[0], turno: parts[1], supervisor: parts[2], partes: agg[key] });
    });
    return out;
  } catch (error) {
    return [];
  }
}

function capNormHeader(h) {
  var s = String(h || '').toLowerCase();
  s = s.replace(/[áàäâ]/g, 'a').replace(/[éèëê]/g, 'e').replace(/[íìïî]/g, 'i')
       .replace(/[óòöô]/g, 'o').replace(/[úùüû]/g, 'u');
  return s.replace(/\s+/g, ' ').trim();
}

function capFindCol(headers, aliases) {
  for (var i = 0; i < aliases.length; i++) {
    var idx = headers.indexOf(aliases[i]);
    if (idx >= 0) return idx;
  }
  return -1;
}

function capNormSector(raw) {
  var s = String(raw || '').toUpperCase().replace(/SECTOR/g, '').replace(/\s+/g, ' ').trim();
  if (s === '9A' || s === '9B') s = '9';
  return s;
}

function capParseFecha(v) {
  if (v instanceof Date && !isNaN(v.getTime())) {
    return Utilities.formatDate(v, 'America/Lima', 'yyyy-MM-dd');
  }
  var s = String(v || '').trim();
  if (!s) return null;
  var m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
  if (m) {
    var y = parseInt(m[3], 10);
    if (y < 100) y += 2000;
    return y + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  }
  m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  var d = new Date(s);
  if (!isNaN(d.getTime())) return Utilities.formatDate(d, 'America/Lima', 'yyyy-MM-dd');
  return null;
}

function capParseNum(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  var s = String(v || '').replace(/,/g, '').trim();
  if (!s) return 0;
  var n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

function getCapacitacionesData() {
  var CAP_SPREADSHEET_ID = '13Tc77ckHi6T_MGVkkyvUyr0Xwjsy8SddShjNPtxk-6E';
  var CAP_SHEET_NAME = 'CONTACTO CIUDADANO 2026';
  try {
    var ss = SpreadsheetApp.openById(CAP_SPREADSHEET_ID);
    var sheet = ss.getSheetByName(CAP_SHEET_NAME);
    if (!sheet) return { error: "No se encontró la hoja '" + CAP_SHEET_NAME + "'." };
    var allRows = sheet.getDataRange().getValues();
    if (allRows.length <= 1) return { capacitaciones: [] };
    var headers = allRows[0].map(capNormHeader);
    var col = {
      sector: capFindCol(headers, ['sector']),
      fecha: capFindCol(headers, ['fecha']),
      jefe: capFindCol(headers, ['jefe de area']),
      coordinador: capFindCol(headers, ['coordinador(a)', 'coordinador']),
      tema: capFindCol(headers, ['tema']),
      publico: capFindCol(headers, ['publico objetivo']),
      hombres: capFindCol(headers, ['benef. hombres', 'benef hombres', 'beneficiarios hombres']),
      mujeres: capFindCol(headers, ['benef. mujeres', 'benef mujeres', 'beneficiarios mujeres']),
      beneficiarios: capFindCol(headers, ['total beneficiarios', 'total de beneficiarios']),
      lugar: capFindCol(headers, ['lugar']),
      subSector: capFindCol(headers, ['sub sector', 'subsector']),
      cuadrante: capFindCol(headers, ['cuadrante'])
    };
    if (col.sector < 0 || col.fecha < 0) {
      return { error: 'No se encontraron las columnas Sector y/o Fecha en la hoja.' };
    }
    var rows = [];
    for (var i = 1; i < allRows.length; i++) {
      var r = allRows[i];
      var fecha = capParseFecha(r[col.fecha]);
      var sector = capNormSector(r[col.sector]);
      if (!fecha && !sector) continue;
      var hombres = col.hombres >= 0 ? capParseNum(r[col.hombres]) : 0;
      var mujeres = col.mujeres >= 0 ? capParseNum(r[col.mujeres]) : 0;
      var beneficiarios = col.beneficiarios >= 0 ? capParseNum(r[col.beneficiarios]) : (hombres + mujeres);
      rows.push({
        sector: sector,
        fecha: fecha,
        jefe: col.jefe >= 0 ? String(r[col.jefe] || '').trim() : '',
        coordinador: col.coordinador >= 0 ? String(r[col.coordinador] || '').trim() : '',
        tema: col.tema >= 0 ? String(r[col.tema] || '').trim() : '',
        publico: col.publico >= 0 ? String(r[col.publico] || '').trim() : '',
        lugar: col.lugar >= 0 ? String(r[col.lugar] || '').trim() : '',
        subSector: col.subSector >= 0 ? String(r[col.subSector] || '').trim() : '',
        cuadrante: col.cuadrante >= 0 ? String(r[col.cuadrante] || '').trim() : '',
        hombres: hombres,
        mujeres: mujeres,
        beneficiarios: beneficiarios
      });
    }
    return { capacitaciones: rows };
  } catch (error) {
    return { error: error.toString() };
  }
}

function getAllData() {
  try {
    var jefes = getJefes();
    var supResult = getSupervisoresData();
    return {
      jefes: jefes,
      supervisores: supResult.error ? [] : supResult.supervisores
    };
  } catch (e) {
    return { error: e.message };
  }
}
