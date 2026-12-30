/*
 * Conduttore, pubblico, capre e auto.
 */
import * as T from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { modello } from './dati.js';
import { anima, curve, ferma, mischia, calmo } from './moto.js';
import { faiPelo } from './pelo.js';

export async function creaAttori(M, TE) {
  const { S, PALCO, mis } = TE;
  const [gH, gP, gC, gA] = await Promise.all(['conduttore.glb', 'pubblico.glb', 'capra.glb', 'auto.glb'].map(modello));
  const inScena = (o, ombre = true) => o.traverse(x => { x.layers.enable(PALCO); if (x.isMesh) { x.castShadow = ombre; x.receiveShadow = true; x.frustumCulled = false; } });

  /* ================= conduttore ================= */
  const H = gH.scene, mixH = new T.AnimationMixer(H), clipH = Object.fromEntries(gH.animations.map(a => [a.name, mixH.clipAction(a)]));
  inScena(H); S.add(H);
  const benda = H.getObjectByName('benda'); if (benda) benda.visible = false;
  const velocita = H.userData.velocita || 1.05;                   // metri al secondo della camminata, scritti nel modello
  let ora = null;
  const passaA = (n, t = .35, una = false) => {
    const a = clipH[n]; if (!a) return 0;
    if (a !== ora) { a.reset(); a.setLoop(una ? T.LoopOnce : T.LoopRepeat); a.clampWhenFinished = una; a.enabled = true; a.setEffectiveWeight(1); a.play(); if (ora) a.crossFadeFrom(ora, t, false); ora = a; }
    return a.getClip().duration;
  };
  passaA('fermo', 0);
  const host = {
    o: H, x: 0, z: -.4, giro: 0,
    metti(x, z, giro = 0) { ferma('host'); host.x = x; host.z = z; host.giro = giro; passaA('fermo', .2); },
    benda(v) { if (benda) benda.visible = v; },
    /* un gesto che torna da solo in posa */
    gesto(n, tieni = 0) { const d = passaA(n, .3, true); anima(.01, () => {}, { ritardo: Math.max(.2, d - .35 + tieni), gruppo: 'gesto', dopo: () => { if (ora === clipH[n]) passaA('fermo', .45); } }); return d; },
    vai(x, z, dopo, giro = 0) {
      ferma('host'); ferma('gesto');
      const x0 = host.x, z0 = host.z, d = Math.hypot(x - x0, z - z0);
      if (d < .12 || calmo) { host.x = x; host.z = z; host.giro = giro; dopo?.(); return 0; }
      const ang = Math.atan2(x - x0, z - z0), g0 = host.giro, dur = d / (velocita * 1.32);
      passaA('cammina', .3);
      anima(.38, t => { host.giro = mischia(g0, ang * .92, t); }, { gruppo: 'host' });
      anima(dur, t => { host.x = mischia(x0, x, t); host.z = mischia(z0, z, t); }, { gruppo: 'host', curva: t => t < .12 ? t * t / .24 / .88 : t > .88 ? 1 - (1 - t) ** 2 / .24 / .88 : (t - .06) / .88 });
      anima(.45, t => { host.giro = mischia(ang * .92, giro, t); }, { ritardo: dur - .28, gruppo: 'host', dopo: () => { passaA('fermo', .4); dopo?.(); } });
      return dur + .2;
    }
  };

  /* ================= pubblico: sagome in controluce ================= */
  const pub = new T.Group(); S.add(pub);
  {
    const var_ = []; gP.scene.updateMatrixWorld(true); gP.scene.traverse(o => { if (o.isMesh) var_.push(o); });
    const radice = o => { while (o && !/^seduto/.test(o.name)) o = o.parent; return o && !o.isMesh ? o : gP.scene; };
    const posti = mis.poltrone.filter((p, i) => ((i * 7919) % 100) < 52), per = var_.map(() => []);
    posti.forEach((p, i) => per[(i * 31 + 7) % var_.length].push(p));
    var_.forEach((o, i) => {
      if (!per[i].length) return;
      o.updateWorldMatrix(true, false); const g = o.geometry, base = o.matrixWorld.clone(); base.elements[12] -= new T.Vector3().setFromMatrixPosition(radice(o).matrixWorld).x; base.elements[14] -= new T.Vector3().setFromMatrixPosition(radice(o).matrixWorld).z;
      const m = new T.MeshStandardMaterial({ vertexColors: !!g.attributes.color, color: 0x8a8080, roughness: .9, envMapIntensity: .25 });
      const im = new T.InstancedMesh(g, m, per[i].length), q = new T.Quaternion();
      per[i].forEach((p, j) => im.setMatrixAt(j, new T.Matrix4().compose(new T.Vector3(p[0], p[1] + .45, p[2] - .02), q.setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI + p[3] + ((j * 37) % 11 - 5) * .03), new T.Vector3(1, 1, 1)).multiply(base)));
      im.frustumCulled = false; im.userData.z = per[i].map(p => p[2]); TE.aFile.push(im); pub.add(im);
    });
  }

  /* ================= capre ================= */
  const capre = [0, 1].map(i => {
    const o = i ? clone(gC.scene) : gC.scene, mix = new T.AnimationMixer(o), cl = Object.fromEntries(gC.animations.map(a => [a.name, mix.clipAction(a)]));
    inScena(o); o.visible = false; S.add(o);
    const peli = []; o.traverse(x => { if (x.isSkinnedMesh && x.geometry.attributes._pelo) peli.push(x); });
    const gusci = M.livello.pr >= .8 ? peli.map(p => { try { return faiPelo(p, { strati: M.liv ? 10 : 16 }); } catch (e) { console.warn('pelo:', e.message); return null; } }).filter(Boolean) : [];
    o.traverse(x => x.layers.enable(PALCO));
    cl.fermo?.play(); if (cl.fermo) cl.fermo.time = i * 2.3;
    return { o, mix, gusci, bela() { const b = cl.bela; if (!b) return; b.reset().setLoop(T.LoopOnce); b.clampWhenFinished = false; b.setEffectiveWeight(1).fadeIn(.15).play(); cl.fermo?.fadeOut(.15); const d = b.getClip().duration; anima(.01, () => {}, { ritardo: d - .25, gruppo: 'bela' + i, dopo: () => { b.fadeOut(.25); cl.fermo?.reset().fadeIn(.25).play(); } }); } };
  });

  /* ================= auto ================= */
  const A = gA.scene, ruote = ['ruota_as', 'ruota_ad', 'ruota_ps', 'ruota_pd'].map(n => A.getObjectByName(n)).filter(Boolean);
  inScena(A); A.visible = false; S.add(A);
  const luciA = []; A.traverse(o => { if (o.isMesh && /fari|fanali/.test(o.material.name)) { o.material = o.material.clone(); luciA.push([o.material, o.material.emissive.clone(), o.material.name]); } });
  const auto = {
    o: A, z: 0,
    fari(v) { luciA.forEach(([m, c, n]) => { m.emissive.copy(c).multiplyScalar(1); m.emissiveIntensity = v * (/fari/.test(n) ? 9 : 4); }); },
    metti(x, z) { A.visible = true; auto.z = z; A.position.set(x, 0, z); },
    muovi(z) { const d = z - auto.z; auto.z = z; A.position.z = z; ruote.forEach(r => { r.rotation.x += d / .384; }); }
  };
  auto.fari(0);

  let liv = -1, prima = [0, 0];
  return {
    host, capre, auto, pub,
    /* mette il premio nella nicchia della porta i */
    premio(i, cosa) {
      const x = TE.porte[i].x;
      if (cosa === 'auto') { auto.metti(x, -6.5); return auto; }
      const c = capre.find(k => !k.o.visible) || capre[0]; c.o.visible = true; c.o.position.set(x, 0, -3.85); c.o.rotation.y = [.62, .55, -.62][i]; c.o.scale.setScalar(1.12); return c;
    },
    via() { capre.forEach(c => { c.o.visible = false; }); A.visible = false; auto.fari(0); },
    aggiorna(dt) {
      /* il passo va alla velocita' vera del corpo, anche quando parte e quando si ferma: cosi' i piedi non scivolano */
      if (ora === clipH.cammina && dt > 0) ora.timeScale = Math.min(1.8, Math.max(.25, Math.hypot(host.x - prima[0], host.z - prima[1]) / dt / velocita));
      prima = [host.x, host.z];
      if (M.liv !== liv) { liv = M.liv; capre.forEach(c => c.gusci.forEach(g => g.strati([16, 12, 8, 5, 0][liv] ?? 0))); }      // meno strati di pelo se il computer fatica
      H.position.set(host.x, 0, host.z); H.rotation.y = host.giro; mixH.update(calmo ? 0 : dt);
      capre.forEach(c => { if (c.o.visible) c.mix.update(calmo ? 0 : dt); });
    }
  };
}
