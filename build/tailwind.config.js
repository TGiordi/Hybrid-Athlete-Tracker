/** Configuración de Tailwind para HAT. Después de cambiar clases en index.html o app.js, correr `npm run build` en esta carpeta. */
module.exports = {
  content: ['../index.html', '../app.js'],
  theme: {
    extend: {
      fontFamily: { sans: ['Montserrat', 'sans-serif'] },
      colors: {
        custom: { bg: '#0a0a0a', card: '#171717', border: '#262626', primary: '#F54927', hover: '#d43e20', text: '#F8FAFC', textMuted: '#94A3B8' }
      }
    }
  },
  plugins: []
};
