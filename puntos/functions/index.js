
'use strict';
const {onSchedule}=require('firebase-functions/v2/scheduler');
const {onCall,HttpsError}=require('firebase-functions/v2/https');
const {onDocumentCreated}=require('firebase-functions/v2/firestore');
const {initializeApp}=require('firebase-admin/app');
const {getFirestore,FieldValue}=require('firebase-admin/firestore');
const {getMessaging}=require('firebase-admin/messaging');
const {createHash}=require('node:crypto');
initializeApp();
const db=getFirestore(),region='us-central1',zone='America/Lima';
const morningMinute=8*60,advanceMinutes=2*60;
const pushTestDelayMs=6000;
const hash=t=>createHash('sha256').update(t).digest('hex');
function validToken(token){return typeof token==='string'&&token.length>=20&&token.length<=4096}
exports.registerClubPush=onCall({region},async req=>{
 if(!req.auth)throw new HttpsError('unauthenticated','Inicia sesión.');
 const token=req.data?.token;if(!validToken(token))throw new HttpsError('invalid-argument','Registro inválido.');
 await db.collection('clubPushDevices').doc(hash(token)).set({uid:req.auth.uid,token,updatedAt:FieldValue.serverTimestamp()});
 return {ok:true};
});
exports.unregisterClubPush=onCall({region},async req=>{
 if(!req.auth)throw new HttpsError('unauthenticated','Inicia sesión.');
 const token=req.data?.token;if(!validToken(token))throw new HttpsError('invalid-argument','Registro inválido.');
 const ref=db.collection('clubPushDevices').doc(hash(token));
 await db.runTransaction(async tx=>{const s=await tx.get(ref);if(s.exists&&s.data().uid===req.auth.uid)tx.delete(ref)});
 return {ok:true};
});
exports.testClubPush=onCall({region},async req=>{
 const uid=req.auth?.uid,token=req.data?.token;
 if(!uid)throw new HttpsError('unauthenticated','Inicia sesión.');
 if(!validToken(token))throw new HttpsError('invalid-argument','Registro inválido.');
 const device=db.collection('clubPushDevices').doc(hash(token));
 const recentTest=db.collection('clubPushTests').doc(uid);
 await db.runTransaction(async tx=>{
  const [registration,previous]=await Promise.all([tx.get(device),tx.get(recentTest)]);
  if(registration.data()?.uid!==uid||registration.data()?.token!==token){
   throw new HttpsError('failed-precondition','Vuelve a activar los avisos en este dispositivo.');
  }
  const lastTest=previous.data()?.sentAt?.toMillis();
  if(lastTest!==undefined&&Date.now()-lastTest<pushTestDelayMs){
   throw new HttpsError('resource-exhausted','La prueba anterior aún se está enviando.');
  }
  tx.set(recentTest,{sentAt:FieldValue.serverTimestamp()});
 });
 await new Promise(resolve=>setTimeout(resolve,pushTestDelayMs));
 const registration=(await device.get()).data();
 if(registration?.uid!==uid||registration?.token!==token){
  throw new HttpsError('failed-precondition','Vuelve a activar los avisos en este dispositivo.');
 }
 try{
  await getMessaging().send({token,data:{kind:'test'},notification:{title:'Manos Monas Club',body:'¡Llegó tu aviso de prueba!'},
   webpush:{headers:{TTL:'120'},notification:{tag:'club-push-test',icon:'https://manosmonas.github.io/web/assets/img/logo.png'},
    fcmOptions:{link:'https://manosmonas.github.io/web/puntos/?tab=reservas'}}});
 }catch(error){
  if(['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(error.code)){
   throw new HttpsError('failed-precondition','Vuelve a activar los avisos en este dispositivo.');
  }
  console.error('Test push delivery failed',error.code||'unknown');
  throw new HttpsError('unavailable','El servicio de avisos no aceptó la prueba.');
 }
 return {accepted:true};
});
function limaParts(now){
 const p=Object.fromEntries(new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));
 return {date:p.year+'-'+p.month+'-'+p.day,minute:Number(p.hour)*60+Number(p.minute)};
}
function dueKind(b,minute){
 if(b.status!=='confirmed'||b.guest===true||typeof b.userId!=='string'||!b.userId||!Number.isInteger(b.start)||b.start<=minute)return null;
 if(minute===morningMinute)return 'morning';
 if(b.start===minute+advanceMinutes)return 'twoHours';
 return null;
}
function appointmentMessage(start){
 const hour=Math.floor(start/60),minutes=String(start%60).padStart(2,'0');
 return {title:'¡Tienes una Cita Programada!',body:'Hoy '+(hour%12||12)+':'+minutes+' '+(hour<12?'a.m.':'p.m.')};
}
async function sendClubNotification(uid,id,kind,notification,tab,isCurrent,retryFailures=false){
 const devices=await db.collection('clubPushDevices').where('uid','==',uid).get();
 for(const device of devices.docs){
  const [current,registration]=await Promise.all([isCurrent(),device.ref.get()]);
  const reg=registration.data();
  if(!current||reg?.uid!==uid||!validToken(reg.token))continue;
  try{
   await getMessaging().send({token:reg.token,data:{kind},notification,webpush:{headers:{TTL:'600'},
    notification:{tag:id,icon:'https://manosmonas.github.io/web/assets/img/logo.png'},
    fcmOptions:{link:'https://manosmonas.github.io/web/puntos/?tab='+tab}}});
  }catch(error){
   if(!['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(error.code)){
    console.error('Push delivery failed',error.code||'unknown');
    if(retryFailures)throw error;
    continue;
   }
   await db.runTransaction(async tx=>{
    const current=(await tx.get(device.ref)).data();
    if(current?.uid===uid&&current.token===reg.token)tx.delete(device.ref);
   });
  }
 }
}
exports.pointsEarnedNotification=onDocumentCreated({document:'visits/{visitId}',region:'southamerica-west1'},async event=>{
 const visit=event.data?.data();
 if(typeof visit?.userId!=='string'||!visit.userId||!Number.isSafeInteger(visit.points)||visit.points<=0)return;
 const visitId=event.params.visitId;
 const id='points-'+visitId;
 const {userId,points}=visit;
 const notice=db.collection('users').doc(userId).collection('reminders').doc(id);
 const reversal=db.collection('voids').doc('void-'+visitId);
 const created=await db.runTransaction(async tx=>{
  const [previous,voided]=await Promise.all([tx.get(notice),tx.get(reversal)]);
  if(previous.exists||voided.exists)return false;
  tx.create(notice,{kind:'points',visitId,points,createdAt:FieldValue.serverTimestamp()});
  return true;
 });
 if(!created)return;
 await sendClubNotification(userId,id,'points',{title:'¡Ganaste '+points+' puntos!',body:'Ya puedes verlos en Manos Monas Club.'},
  'recompensas',async()=>!(await reversal.get()).exists);
});
exports.bookingReminders=onSchedule({region,schedule:'* 8,13-19 * * *',timeZone:zone,timeoutSeconds:120,retryCount:2},async event=>{
 const scheduled=new Date(event.scheduleTime),actual=new Date();
 if(!Number.isFinite(scheduled.getTime())||actual-scheduled>10*60*1000)return;
 const {date,minute}=limaParts(scheduled);
 const now=limaParts(actual);
 if(now.date!==date||(minute>morningMinute&&minute<13*60))return;
 let appointments=db.collection('reservations').where('date','==',date);
 if(minute!==morningMinute)appointments=appointments.where('start','==',minute+advanceMinutes);
 const snap=await appointments.get();
 for(const doc of snap.docs){
  const b=doc.data(),kind=dueKind(b,minute);if(!kind||b.start<=now.minute)continue;
  // Reutiliza la clave del aviso previo para evitar duplicados durante una actualización.
  const id=hash(doc.id+'|'+date+'|'+(kind==='morning'?'morning':'hour|'+b.start));
  const reminder=db.collection('users').doc(b.userId).collection('reminders').doc(id);
  const claimed=await db.runTransaction(async tx=>{
   const [fresh,prior]=await Promise.all([tx.get(doc.ref),tx.get(reminder)]);
   if(prior.exists||!fresh.exists)return false;
   const f=fresh.data();
   if(f.userId!==b.userId||f.date!==date||f.start!==b.start||dueKind(f,minute)!==kind)return false;
   tx.create(reminder,{reservationId:doc.id,date,start:b.start,kind,createdAt:FieldValue.serverTimestamp()});
   return true;
  });
  if(!claimed)continue;
  await sendClubNotification(b.userId,id,'appointment',appointmentMessage(b.start),'reservas',async()=>{
   const f=(await doc.ref.get()).data();
   return f?.status==='confirmed'&&f.date===date&&f.start===b.start&&f.userId===b.userId;
  });
 }
});

const rewardCosts = new Map([
  ['manicura', 250], ['pedicura', 250], ['lifting', 200], ['laminado-cejas', 200],
  ['limpieza-facial', 300], ['depilacion-hindu', 50], ['alisado', 750]
]);

function redemptionCost(rewardId) {
  const cost = rewardCosts.get(rewardId);
  if (!cost) throw new HttpsError('failed-precondition', 'Recompensa desconocida.');
  return cost;
}

async function pendingRewards(tx, uid) {
  const query = db.collection('redemptions').where('userId', '==', uid).where('status', '==', 'pending');
  const snapshot = await tx.get(query);
  return snapshot.docs.map(doc => doc.data().rewardId);
}

exports.requestClubReward = onCall({region}, async req => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Inicia sesión.');
  const rewardId = req.data?.rewardId;
  const cost = redemptionCost(rewardId);
  const clientRef = db.collection('users').doc(uid);
  const redemption = db.collection('redemptions').doc();
  await db.runTransaction(async tx => {
    const client = await tx.get(clientRef);
    if (!client.exists) throw new HttpsError('failed-precondition', 'No encontramos tu saldo.');
    const pending = await pendingRewards(tx, uid);
    if (pending.includes(rewardId)) throw new HttpsError('already-exists', 'Ya solicitaste esta recompensa.');
    const reserved = pending.reduce((sum, id) => sum + redemptionCost(id), 0);
    if (client.data().points - reserved < cost) {
      throw new HttpsError('failed-precondition', 'Los puntos disponibles no alcanzan para este premio.');
    }
    tx.update(clientRef, {reservedPoints: reserved + cost});
    tx.create(redemption, {userId: uid, rewardId, status: 'pending', createdAt: FieldValue.serverTimestamp()});
  });
  return {id: redemption.id};
});

exports.resolveClubReward = onCall({region}, async req => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Inicia sesión.');
  const {id, approve} = req.data || {};
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || typeof approve !== 'boolean') {
    throw new HttpsError('invalid-argument', 'Solicitud inválida.');
  }
  const redemption = db.collection('redemptions').doc(id);
  await db.runTransaction(async tx => {
    const admin = await tx.get(db.collection('admins').doc(uid));
    if (admin.data()?.enabled !== true) throw new HttpsError('permission-denied', 'Acceso restringido.');
    const record = (await tx.get(redemption)).data();
    if (record?.status !== 'pending') throw new HttpsError('failed-precondition', 'Canje ya procesado.');
    const clientRef = db.collection('users').doc(record.userId);
    const client = (await tx.get(clientRef)).data();
    if (!client) throw new HttpsError('failed-precondition', 'Clienta no encontrada.');
    const cost = redemptionCost(record.rewardId);
    const pending = await pendingRewards(tx, record.userId);
    const reserved = pending.reduce((sum, rewardId) => sum + redemptionCost(rewardId), 0);
    const balance = {reservedPoints: reserved - cost};
    if (approve) {
      if (client.points < cost) throw new HttpsError('failed-precondition', 'La clienta no tiene suficientes puntos.');
      Object.assign(balance, {points: client.points - cost, redemptionCount: (client.redemptionCount || 0) + 1,
        updatedAt: FieldValue.serverTimestamp(), lastEventId: id, lastEventType: 'redemption'});
    }
    tx.update(clientRef, balance);
    tx.update(redemption, {status: approve ? 'approved' : 'rejected', processedBy: uid, processedAt: FieldValue.serverTimestamp()});
  });
  return {ok: true};
});

const rewardNames = new Map([
  ['manicura', 'Manicura'], ['pedicura', 'Pedicura'], ['lifting', 'Lifting de pestañas'],
  ['laminado-cejas', 'Laminado de cejas'], ['limpieza-facial', 'Limpieza facial'],
  ['depilacion-hindu', 'Depilación hindú'], ['alisado', 'Descuento 50% alisado orgánico']
]);

exports.redemptionRequestedAlerts = onDocumentCreated({
  document: 'redemptions/{requestId}', region: 'southamerica-west1', retry: true
}, async event => {
  const request = event.data?.data();
  if (request?.status !== 'pending' || !rewardNames.has(request.rewardId)) return;
  const [admins, client] = await Promise.all([
    db.collection('admins').where('enabled', '==', true).get(),
    db.collection('users').doc(request.userId).get()
  ]);
  const alert = {
    kind: 'redemption', requestId: event.params.requestId,
    clientName: client.data()?.displayName?.trim() || 'Una clienta',
    rewardName: rewardNames.get(request.rewardId), createdAt: request.createdAt
  };
  for (const admin of admins.docs) {
    const ref = admin.ref.collection('alerts').doc(event.params.requestId);
    await db.runTransaction(async tx => {
      if (!(await tx.get(ref)).exists) tx.create(ref, alert);
    });
  }
});

exports.adminRedemptionPush = onDocumentCreated({
  document: 'admins/{uid}/alerts/{requestId}', region: 'southamerica-west1', retry: true
}, async event => {
  const alert = event.data?.data();
  if (alert?.kind !== 'redemption') return;
  const {uid, requestId} = event.params;
  const notification = {title: 'Nueva solicitud de canje', body: alert.clientName + ' solicitó ' + alert.rewardName + '.'};
  await sendClubNotification(uid, 'redemption-' + requestId, 'redemption', notification, 'admin', async () => {
    const [admin, request] = await Promise.all([
      db.collection('admins').doc(uid).get(), db.collection('redemptions').doc(requestId).get()
    ]);
    return admin.data()?.enabled === true && request.data()?.status === 'pending';
  }, true);
});
