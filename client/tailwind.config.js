import animate from 'tailwindcss-animate';

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
          soft: 'hsl(var(--primary-soft))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
          soft: 'hsl(var(--destructive-soft))',
        },
        success: {
          DEFAULT: 'hsl(var(--success))',
          foreground: 'hsl(var(--success-foreground))',
          soft: 'hsl(var(--success-soft))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        ink: {
          DEFAULT: 'hsl(var(--ink))',
          foreground: 'hsl(var(--ink-foreground))',
        },
        // 旧别名：值已对齐新色板，页面逐步迁移后删除
        paper: '#FAF9FF',
        surface: '#FFFFFF',

        line: '#EEEDF7',
        accentsoft: '#EEF2FF',
        correct: 'hsl(var(--success))',
        correctsoft: 'hsl(var(--success-soft))',
        wrong: 'hsl(var(--destructive))',
        wrongsoft: 'hsl(var(--destructive-soft))',
        ambersoft: '#F6F5FE',
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 3px)',
        sm: 'calc(var(--radius) - 6px)',
      },
      fontSize: {
        meta: ['12px', { lineHeight: '18px' }],
        label: ['13px', { lineHeight: '20px' }],
        body: ['14px', { lineHeight: '22px' }],
        title: ['15px', { lineHeight: '23px' }],
        heading: ['17px', { lineHeight: '25px' }],
        display: ['24px', { lineHeight: '32px' }],
        page: ['26px', { lineHeight: '34px' }],
      },
      boxShadow: {
        soft: 'var(--shadow-soft)',
        pop: 'var(--shadow-pop)',
        inset: 'inset 0 1px 0 0 rgb(255 255 255 / 0.6)',
      },
      maxWidth: { reading: '760px', shell: '812px', wide: '960px', content: '688px', phone: '480px' },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'system-ui', 'sans-serif'],
        serifcn: ['Songti SC', 'STSong', 'Noto Serif SC', 'SimSun', 'serif'],
      },
      transitionTimingFunction: {
        smooth: 'cubic-bezier(0.22, 0.8, 0.24, 1)',
      },
      keyframes: {
        'accordion-down': { from: { height: '0' }, to: { height: 'var(--radix-accordion-content-height)' } },
        'accordion-up': { from: { height: 'var(--radix-accordion-content-height)' }, to: { height: '0' } },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
      },
    },
  },
  plugins: [animate],
};
