/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: { extend: {
    colors: { primary: {50:'#eff6ff',100:'#dbeafe',200:'#bfdbfe',500:'#2584f7',600:'#0b6eea',700:'#0959bf'}, ink: '#12264a', muted:'#627494', canvas:'#f4f7fc' },
    fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui','sans-serif'] },
    boxShadow: { soft:'0 5px 24px rgba(41,76,127,.055)' },
    borderRadius: { card:'16px' }
  } }, plugins: []
};
