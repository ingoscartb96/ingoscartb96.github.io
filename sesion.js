/* Integración para la portada de PRIMER partido. Cargar en su HTML, no en el iframe.
   Configurar origenApp EXACTO del iframe googleusercontent de ESTA implementación,
   iframe = elemento externo que carga DATOS, app = api_acceso_config().r.app.
   No usar comodines ni aceptar todos los subdominios googleusercontent.com.
   Al actualizar service worker conservar localStorage; iniciar directamente DATOS sin pase.
   La portada está en otro repositorio: este archivo es el relevo instalable.
   .61: además de la sesión guarda la cola de capturas por enviar (IndexedDB cd_cola_<app>): en iPhone lo del marco se borra al cerrar. */
window.instalarSesionCaldeher = function (config) {
  'use strict';
  if (!config || !config.iframe || !/^https:\/\/[a-z0-9-]+\.googleusercontent\.com$/.test(config.origenApp) || !/^[A-Za-z0-9_-]{20}$/.test(config.app)) throw Error('Configuración de portada incompleta');
  const clave = 'cd_sesion_' + config.app;
  // Apps Script envuelve la app en varios marcos: se sube por `parent` (leerlo entre sitios sí se permite; nada más).
  function esDeLaApp(w) {
    try {
      const marco = config.iframe.contentWindow;
      for (let nivel = 0; w && nivel <= 4; nivel++) {
        if (w === marco) return true;
        if (w.parent === w) break;
        w = w.parent;
      }
    } catch (_) {}
    return false;
  }

  /* ---------- cola de capturas ---------- */
  const valeId = id => typeof id === 'string' && /^[A-Za-z0-9_.:\-]{1,120}$/.test(id);
  const fotosDe = id => IDBKeyRange.bound(id + '#', id + '#\uffff');   // «#» no puede venir en un id
  const cuando = x => Number(x.creado) || Date.parse(x.creado) || Date.parse(x.creadoEn) || 0;
  // .61: dos ventanas usan el mismo id (lista y nota del día). `c`: los `creado` que conoce quien pide; `ver`: la versión que tiene de la última.
  const esOtra = (v, c, ver) => !!(v && cuando(v) && c.length && (c.indexOf(cuando(v)) < 0 || (cuando(v) === c[c.length - 1] && (v.ver || 1) > (ver || v.ver || 1))));
  let abierta = null, pidioDurar = false;
  function abre() {
    if (abierta) return abierta;
    const p = new Promise((ok, mal) => {
      let tarde = false;
      const reloj = setTimeout(() => { tarde = true; mal(Error('BASE_BLOQUEADA')); }, 6000);
      const rq = indexedDB.open('cd_cola_' + config.app, 1);
      rq.onupgradeneeded = () => { rq.result.createObjectStore('pendientes', { keyPath: 'id' }); rq.result.createObjectStore('fotos'); };
      rq.onsuccess = () => {
        clearTimeout(reloj); const db = rq.result;
        if (tarde) return db.close();
        db.onversionchange = db.onclose = () => { db.close(); if (abierta === p) abierta = null; };
        ok(db);
      };
      rq.onerror = () => { clearTimeout(reloj); mal(rq.error); };
    });
    p.catch(() => { if (abierta === p) abierta = null; });
    return (abierta = p);
  }
  // fn pide lo que necesite y deja la respuesta en `res`; `falla(motivo)` deshace todo.
  function tx(modo, fn, repetida) {
    return abre().then(db => new Promise((ok, mal) => {
      let t, motivo = null;
      const res = {};
      // Safari puede soltar la conexión sin avisar: se reabre y se repite una vez.
      try { t = db.transaction(['pendientes', 'fotos'], modo); } catch (e) { abierta = null; db.close(); return repetida ? mal(e) : ok(tx(modo, fn, true)); }
      const reloj = setTimeout(() => { try { t.abort(); } catch (_) {} }, 30000);
      const falla = m => { motivo = m; try { t.abort(); } catch (_) {} };
      t.oncomplete = () => { clearTimeout(reloj); ok(res); };
      t.onabort = () => { clearTimeout(reloj); mal(Error(motivo || (t.error && t.error.name) || 'FALLA')); };
      try { fn(t.objectStore('pendientes'), t.objectStore('fotos'), res, falla); } catch (e) { falla(e.name); }
    }));
  }
  function pon(item, fotos, conoce) {
    const texto = JSON.stringify(item) || 'null';
    if (new Blob([texto]).size > 200 * 1024) throw Error('DATO_GRANDE');
    item = JSON.parse(texto);   // .61: sólo entra lo que se midió
    if (!item || !valeId(item.id) || !Array.isArray(item.fotos) || item.fotos.length > 40 || !item.fotos.every(x => x === true || x === null)) throw Error('DATO_INVALIDO');
    if (!Array.isArray(fotos) || !fotos.every(x => x && Number.isInteger(x.i) && item.fotos[x.i] === true && x.b instanceof ArrayBuffer && x.b.byteLength <= 60 * 1048576 && /^image\/(jpeg|png|webp)$/.test(x.t))) throw Error('FOTO_INVALIDA');
    if (!pidioDurar) { pidioDurar = true; try { navigator.storage.persist().catch(() => {}); } catch (_) {} }
    return tx('readwrite', (p, f, res, falla) => {
      const escribe = () => {
        f.getAllKeys(fotosDe(item.id)).onsuccess = e => {
          const hay = new Set(e.target.result), llegan = new Set(fotos.map(x => x.i));
          for (let i = 0; i < item.fotos.length; i++) if (item.fotos[i] && !llegan.has(i) && !hay.has(item.id + '#' + i)) return falla('FALTA_FOTO');
          hay.forEach(k => { if (!item.fotos[Number(k.slice(item.id.length + 1))]) f.delete(k); });
          fotos.forEach(x => f.put({ b: x.b, t: x.t }, item.id + '#' + x.i));
          p.put(item);
        };
      };
      p.get(item.id).onsuccess = e => {
        const v = e.target.result;
        if (!v) return void (p.count().onsuccess = n => (n.target.result >= 300 ? falla('LLENO') : escribe()));
        // .61: aquí se compara, en la misma transacción: la de otra ventana no se pisa
        const mia = cuando(item);
        if (mia && cuando(v) && cuando(v) !== mia && (conoce || []).indexOf(cuando(v)) < 0) return falla('OTRA_CAPTURA');
        if (cuando(v) === mia && (v.ver || 1) > (item.ver || 1)) { res.vieja = true; return; }   // otra ventana ya la corrigió: queda la corregida
        escribe();
      };
    });
  }
  const OPERACIONES = {
    lista: () => tx('readonly', (p, f, res) => { p.getAll().onsuccess = e => { res.items = e.target.result; }; }),
    pon: d => pon(d.item, d.fotos, d.conoce),
    foto: d => {
      if (!valeId(d.id) || !Number.isInteger(d.i) || d.i < 0 || d.i >= 40) throw Error('DATO_INVALIDO');
      return tx('readonly', (p, f, res) => { res.b = null; f.get(d.id + '#' + d.i).onsuccess = e => { const x = e.target.result; if (x) { res.b = x.b; res.t = x.t; } }; });
    },
    // Pone a salvo lo que había con ese id antes de que otra captura lo ocupe: cambia de llave con sus fotos, de una vez.
    aparta: d => {
      if (!valeId(d.id) || !valeId(d.a) || d.a === d.id) throw Error('DATO_INVALIDO');
      return tx('readwrite', (p, f, res) => {
        res.item = null;
        p.get(d.id).onsuccess = e => {
          const x = e.target.result;
          if (!x || (d.creado && cuando(x) !== d.creado)) return;   // .61: sólo la que se pidió apartar
          res.item = Object.assign({}, x, { id: d.a, reg: x.reg || x.id });
          p.put(res.item); p.delete(d.id);
          f.openCursor(fotosDe(d.id)).onsuccess = c => { const k = c.target.result; if (!k) return; f.put(k.value, d.a + k.key.slice(d.id.length)); k.delete(); k.continue(); };
        };
      });
    },
    quita: d => {
      if (!valeId(d.id)) throw Error('DATO_INVALIDO');
      return tx('readwrite', (p, f, res) => {
        p.get(d.id).onsuccess = e => {
          if (esOtra(e.target.result, Array.isArray(d.c) ? d.c : [], d.ver)) { res.otra = true; return; }   // .61: no se borra
          p.delete(d.id); f.delete(fotosDe(d.id));
        };
      });
    }
  };
  function cola(d, destino) {
    if (!Object.prototype.hasOwnProperty.call(OPERACIONES, d.op)) return;
    const responde = (r, pasan) => { try { destino.postMessage(Object.assign({ tipo: 'caldeher-cola-respuesta', nonce: d.nonce }, r), config.origenApp, pasan || []); } catch (_) {} };
    // Todas pasan por los mismos pasos: se atienden en el orden en que llegaron.
    new Promise(ok => ok(OPERACIONES[d.op](d))).then(r => responde(Object.assign({ ok: true }, r), r.b ? [r.b] : []), x => responde({ ok: false, motivo: String((x && x.message) || x) }));
  }

  function recibe(e) {
    const d = e.data;
    if (e.origin !== config.origenApp || !e.source || !d || (d.tipo !== 'caldeher-sesion' && d.tipo !== 'caldeher-cola') || d.app !== config.app) return;
    if (!esDeLaApp(e.source) || !/^[0-9-]{10,80}$/.test(d.nonce)) return;
    if (d.tipo === 'caldeher-cola') return cola(d, e.source);
    if (!['leer', 'guardar'].includes(d.op)) return;
    if (d.op === 'guardar' && d.token !== null && (typeof d.token !== 'string' || !/^D1\.[a-f0-9-]{36}\.\d{13}\.[A-Za-z0-9_-]{43}$/.test(d.token))) return;
    let token = null, guardado = false;
    try {
      if (d.op === 'guardar') { if (d.token) localStorage.setItem(clave, d.token); else localStorage.removeItem(clave); }
      token = localStorage.getItem(clave); guardado = true;
    } catch (_) {}
    e.source.postMessage({ tipo: 'caldeher-sesion-respuesta', nonce: d.nonce, token: d.op === 'leer' ? token : null, guardado: guardado }, config.origenApp);
  }
  window.addEventListener('message', recibe);
  try { const u = new URL(location.href); u.searchParams.delete('pase'); u.searchParams.delete('token'); history.replaceState(null, '', u.pathname + u.search + u.hash); } catch (_) {}
  return function () { window.removeEventListener('message', recibe); };
};
