/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './index.tsx', './App.tsx', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        'neutral-850': '#1f1f1f',
      },
      zIndex: {
        15: '15',
      },
    },
  },
  plugins: [],
};
