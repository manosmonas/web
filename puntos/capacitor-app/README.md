# Manos Monas Club — Capacitor (piloto 0.1.10)

El origen único de interfaz es `puntos/index.html` de la misma rama. El script copia recursos y aplica un puente de Google únicamente al paquete Android, sin modificar la web pública. Capacitor 8 apunta a Android API 36. El identificador registrado es `pe.manosmonas.club.android`.

## Prueba
Node 22+, Java 21, SDK Android 36.
```sh
npm install
npm run prepareWeb
npm run androidInit
npm run androidSync
cd android && ./gradlew assembleDebug
```
Sin configuración Android se empaqueta el modo demo sin escrituras. Para probar Google real, colocar el google-services.json correspondiente en android/app/, habilitar el proveedor Google y registrar SHA-1/SHA-256 de la firma de prueba en Firebase; ejecutar CLUB_LIVE_AUTH=1 npm run prepareWeb y npm run androidSync. No subir credenciales de firma al repositorio.

El APK debug no reemplaza una instalación de Play firmada con otro certificado. No desinstalar la versión existente para probar sin decidir antes cómo preservar su estado local.

Pendiente antes de publicar: validar Google/Firebase, cámara/QR, videos, audio, permisos y navegación; adaptar FCM nativo (Web Push no equivale a FCM Android); verificar versionCode publicado y firma de carga original. El piloto no es un AAB de producción. La rama Expo se conserva. No modificar reglas ni Cloud Functions de producción para este piloto.
