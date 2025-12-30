/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Geist"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"Geist Mono"', '"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        // Rich charcoal base - deep, premium black
        canvas: {
          DEFAULT: '#0a0a0a',
          deep: '#050505',
          elevated: '#141414',
        },
        // Glass surfaces - subtle translucent layers
        glass: {
          light: 'rgba(255, 255, 255, 0.06)',
          DEFAULT: 'rgba(255, 255, 255, 0.03)',
          dark: 'rgba(0, 0, 0, 0.4)',
          border: 'rgba(255, 255, 255, 0.08)',
          'border-light': 'rgba(255, 255, 255, 0.12)',
        },
        // Pure white text hierarchy
        text: {
          primary: 'rgba(255, 255, 255, 0.95)',
          secondary: 'rgba(255, 255, 255, 0.70)',
          muted: 'rgba(255, 255, 255, 0.50)',
          subtle: 'rgba(255, 255, 255, 0.35)',
        },
        // Accent - slightly cooler blue
        accent: {
          DEFAULT: '#3B82F6',
          light: '#60A5FA',
          glow: 'rgba(59, 130, 246, 0.35)',
        },
        // Legacy support
        workspace: {
          bg: '#0a0a0a',
          panel: '#141414',
          accent: '#3B82F6',
        },
        surface: {
          base: '#0a0a0a',
          elevated: 'rgba(255, 255, 255, 0.03)',
          overlay: 'rgba(10, 10, 10, 0.95)',
        },
      },
      boxShadow: {
        'soft': '0 1px 2px rgba(0, 0, 0, 0.3)',
        'elevated': '0 4px 16px rgba(0, 0, 0, 0.4)',
        'floating': '0 8px 32px rgba(0, 0, 0, 0.5)',
        // Glass-specific shadows
        'glass': '0 4px 24px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.1)',
        'glass-lg': '0 8px 40px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.1)',
        'inner-glow': 'inset 0 1px 0 rgba(255, 255, 255, 0.1), inset 0 -1px 0 rgba(255, 255, 255, 0.05)',
        'accent-glow': '0 0 20px rgba(59, 130, 246, 0.25)',
      },
      backgroundImage: {
        'glass-gradient': 'linear-gradient(to bottom, rgba(255,255,255,0.1), rgba(255,255,255,0.02))',
        'accent-gradient': 'linear-gradient(135deg, #60A5FA 0%, #3B82F6 100%)',
        'glow-radial': 'radial-gradient(ellipse at center, rgba(96,165,250,0.15) 0%, transparent 70%)',
      },
      animation: {
        'fade-in': 'fadeIn 200ms ease-out',
        'fade-out': 'fadeOut 200ms ease-out forwards',
        'slide-up': 'slideUp 250ms ease-out',
        'slide-up-sheet': 'slideUpSheet 350ms cubic-bezier(0.32, 0.72, 0, 1)',
        'slide-down': 'slideDownSheet 250ms ease-in forwards',
        'scale-in': 'scaleIn 150ms ease-out',
        'pulse-subtle': 'pulseSubtle 2s ease-in-out infinite',
        'tap': 'tap 100ms ease-out',
        'bounce-sm': 'bounceSm 400ms cubic-bezier(0.34, 1.56, 0.64, 1)',
      },
      keyframes: {
        fadeIn: {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        fadeOut: {
          from: { opacity: '1' },
          to: { opacity: '0' },
        },
        slideUp: {
          from: { transform: 'translateY(8px)', opacity: '0' },
          to: { transform: 'translateY(0)', opacity: '1' },
        },
        slideUpSheet: {
          from: { transform: 'translateY(100%)' },
          to: { transform: 'translateY(0)' },
        },
        slideDownSheet: {
          from: { transform: 'translateY(0)' },
          to: { transform: 'translateY(100%)' },
        },
        scaleIn: {
          from: { transform: 'scale(0.95)', opacity: '0' },
          to: { transform: 'scale(1)', opacity: '1' },
        },
        pulseSubtle: {
          '0%, 100%': { opacity: '0.6' },
          '50%': { opacity: '1' },
        },
        tap: {
          '0%': { transform: 'scale(1)' },
          '50%': { transform: 'scale(0.97)' },
          '100%': { transform: 'scale(1)' },
        },
        bounceSm: {
          '0%': { transform: 'scale(0.95)' },
          '50%': { transform: 'scale(1.02)' },
          '100%': { transform: 'scale(1)' },
        },
      },
    },
  },
  plugins: [],
};
