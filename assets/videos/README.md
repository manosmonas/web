# Medios del carrusel

Coloca los videos MP4 en esta carpeta y registra cada archivo en `carousel.json`. El carrusel muestra solo lo que figure en esa lista.

Ejemplo de video:

```json
[
  {
    "type": "video",
    "src": "../assets/videos/mi-video.mp4",
    "alt": "Trabajo de manicura",
    "eyebrow": "Manicura",
    "title": "Diseños hechos en el estudio",
    "copy": "Inspírate para tu próxima visita.",
    "gift": "💅"
  }
]
```

También puedes agregar diapositivas con `"type": "image"` y una ruta a una foto. Los videos se reproducen en silencio y al terminar pasan a la siguiente diapositiva.