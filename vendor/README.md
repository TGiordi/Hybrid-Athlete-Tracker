# Librerías externas

Copias exactas de los paquetes publicados en npm, alojadas acá para no depender de CDNs de terceros y para que la app funcione sin conexión.

| Archivo | Paquete | Versión | Licencia |
|---|---|---|---|
| chart-4.6.3.umd.min.js | chart.js | 4.6.3 | MIT |
| supabase-js-2.120.1.umd.js | @supabase/supabase-js | 2.120.1 | MIT |
| sortable-1.15.7.min.js | sortablejs | 1.15.7 | MIT |
| html2pdf-0.10.1.bundle.min.js | html2pdf.js | 0.10.1 | MIT (incluye jsPDF y html2canvas, MIT) |

Para actualizar una librería: bajar la versión nueva con `npm pack <paquete>@<versión>`, copiar el archivo con el nombre nuevo, cambiar la ruta en `index.html` y en `sw.js`, y subir `CACHE_VERSION` en `sw.js`.
