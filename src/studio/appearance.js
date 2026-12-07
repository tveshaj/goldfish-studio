// Loaded before styles so the browser's canvas uses the saved scheme immediately.
(() => {
  const COOKIE = 'goldfish_studio_appearance';
  const ROOM = { dark: '#191919', light: '#efede8' };
  const meta = document.querySelector('meta[name="color-scheme"]');
  const themeColor = document.querySelector('meta[name="theme-color"]');
  const appearance = {
    read() {
      const value = document.cookie.split('; ').find((part) => part.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
      return value === 'light' ? 'light' : 'dark';
    },
    current() {
      const preference = this.read();
      return { preference, scheme: preference };
    },
    apply() {
      const { scheme } = this.current();
      meta.content = scheme;
      themeColor.content = ROOM[scheme];
      document.documentElement.style.backgroundColor = ROOM[scheme];
      if (document.body) document.body.classList.toggle('light', scheme === 'light');
      window.dispatchEvent(new Event('gs-appearance-change'));
    },
    save(preference) {
      if (!['light', 'dark'].includes(preference)) throw new Error('Invalid studio appearance.');
      document.cookie = COOKIE + '=' + preference + '; Max-Age=31536000; Path=/; SameSite=Lax';
      if (this.read() !== preference) throw new Error('Could not save your studio appearance. Check whether cookies are enabled.');
      this.apply();
    }
  };
  appearance.apply();
  window.addEventListener('focus', () => appearance.apply());
  window.GoldfishAppearance = appearance;
})();
