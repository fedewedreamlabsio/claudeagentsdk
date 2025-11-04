/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Inter"', 'system-ui', 'sans-serif'],
      },
      colors: {
        workspace: {
          bg: '#0f172a',
          panel: '#111827',
          accent: '#38bdf8',
        },
      },
    },
  },
  plugins: [],
};
