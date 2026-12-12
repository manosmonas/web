import { cp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const club = resolve(app, '..');
const repo = resolve(club, '..');
const out = resolve(app, 'www');
const live = process.env.CLUB_LIVE_AUTH === '1';
function replaceOnce(s, old, next) {
  if (s.split(old).length !== 2) throw new Error('Web source changed; review bridge: ' + old.slice(0,100));
  return s.replace(old, next);
}
await rm(out,{recursive:true,force:true});
await mkdir(resolve(out,'puntos'),{recursive:true});
await cp(resolve(repo,'assets'),resolve(out,'assets'),{recursive:true});
await cp(resolve(club,'images'),resolve(out,'puntos/images'),{recursive:true});
for(const f of ['manifest.webmanifest']) await cp(resolve(club,f),resolve(out,'puntos',f));
for(const f of ['privacidad.html','eliminacion-de-datos.html']) await cp(resolve(repo,f),resolve(out,f));
let html = await readFile(resolve(club,'index.html'),'utf8');
html = replaceOnce(html,'const result=await auth.signInWithPopup(authProvider);',`let result;
   if(window.Capacitor?.isNativePlatform()){
     if(facebook)throw new Error('Usa Google en la aplicación Android.');
     const plugin=window.Capacitor.Plugins.FirebaseAuthentication;
     if(!plugin)throw new Error('Google no está disponible en esta compilación.');
     const nativeResult=await plugin.signInWithGoogle({skipNativeAuth:true});
     const idToken=nativeResult.credential?.idToken;
     const accessToken=nativeResult.credential?.accessToken;
     if(!idToken&&!accessToken)throw new Error('Google no devolvió una credencial.');
     result=await auth.signInWithCredential(firebase.auth.GoogleAuthProvider.credential(idToken||null,accessToken||null));
   }else result=await auth.signInWithPopup(authProvider);`);
html = replaceOnce(html,"Ingresa rápidamente con Google o Facebook.","Ingresa rápidamente con Google.");
html = replaceOnce(html,",e('button',{className:'button secondary full',type:'button',onClick:()=>login('facebook')},'ⓕ Continuar con Facebook')","");
if(!live){
  html=replaceOnce(html,'window.MANOS_MONAS_ENABLE_DATA = true;','window.MANOS_MONAS_ENABLE_DATA = false;');
  html=replaceOnce(html,'window.MANOS_MONAS_ENABLE_WRITES = true;','window.MANOS_MONAS_ENABLE_WRITES = false;');
}
await writeFile(resolve(out,'puntos/index.html'),html);
const url='/puntos/index.html'+(live?'':'?demo=1');
await writeFile(resolve(out,'index.html'),`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Manos Monas Club</title></head><body><a href="${url}">Abrir Manos Monas Club</a><script>location.replace(${JSON.stringify(url)});</script></body></html>`);
console.log('Packaged current Club web in '+(live?'live-auth test':'read-only demo')+' mode');
