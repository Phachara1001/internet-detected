/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{vue,js,ts}'],
  theme: {
    extend: {
      keyframes: {
        'critical-blink': {
          '0%, 100%': {
            borderColor: 'rgb(239 68 68)',
            boxShadow: '0 0 0 1px rgba(239, 68, 68, 0.7), 0 0 24px rgba(239, 68, 68, 0.35)',
            backgroundColor: 'rgba(69, 10, 10, 0.55)',
          },
          '50%': {
            borderColor: 'rgba(127, 29, 29, 0.9)',
            boxShadow: '0 0 0 0 rgba(239, 68, 68, 0)',
            backgroundColor: 'rgba(15, 23, 42, 0.95)',
          },
        },
      },
      animation: {
        'critical-blink': 'critical-blink 1.1s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
