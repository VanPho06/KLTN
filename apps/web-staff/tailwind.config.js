/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: { extend: {
    colors: { primary: {50:'#ecfeff',100:'#cffafe',200:'#a5f3fc',300:'#67e8f9',400:'#22d3ee',500:'#0891b2',600:'#0e7490',700:'#155e75',800:'#164e63',900:'#164e63'}, ink: '#0f172a', muted:'#475569', canvas:'#f8fafc' },
    fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui','sans-serif'] },
    boxShadow: { soft:'0 1px 3px rgba(15,23,42,.06)' },
    borderRadius: { card:'12px' }
  } }, plugins: []
};
