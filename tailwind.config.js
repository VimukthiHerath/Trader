/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        // "Harbour": deep sea-green ink, cool mineral canvas, one petrol-blue accent.
        ink: { DEFAULT: '#12262b', 2: '#2c4247', mute: '#576c71', faint: '#84969a' },
        canvas: '#f2f5f4',
        line: { DEFAULT: '#dce4e3', strong: '#c0cdcb' },
        accent: { DEFAULT: '#0a6c8b', hover: '#085873', soft: '#e6f3f7', ring: '#b2d9e5' },
        ok: { DEFAULT: '#1c7c54', soft: '#e8f5ee', line: '#b9e0cc' },
        warn: { DEFAULT: '#9a5806', soft: '#fdf4e3', line: '#f1d9a3' },
        bad: { DEFAULT: '#b42318', soft: '#fdeeec', line: '#f5c6c1' },
      },
      boxShadow: {
        card: '0 1px 2px rgba(18,38,43,0.04), 0 1px 3px rgba(18,38,43,0.06)',
        pop: '0 8px 24px rgba(18,38,43,0.10), 0 2px 6px rgba(18,38,43,0.06)',
      },
      borderRadius: { xl: '12px' },
    },
  },
  plugins: [],
}
