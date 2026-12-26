const plugin = require('tailwindcss/plugin');

const studioColors = [
  'canvas', 'panel', 'surface', 'control', 'control-hover', 'line', 'edge',
  'ink', 'body', 'muted', 'subtle', 'tint', 'primary', 'primary-hover',
  'on-primary', 'accent', 'warning', 'viewer',
];

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './index.tsx', './App.tsx', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ...Object.fromEntries(studioColors.map(name => [name, `rgb(var(--${name}) / <alpha-value>)`])),
        sage: '#96a585',
      },
      boxShadow: {
        floating: '0 12px 32px rgb(var(--shadow))',
      },
      zIndex: {
        15: '15',
      },
    },
  },
  plugins: [plugin(({ addVariant }) => addVariant('light', ':where([data-theme="light"]) &'))],
};
