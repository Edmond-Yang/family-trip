(function () {
  try {
    var mode = localStorage.getItem('ft_theme_v2') || 'system';
    var isDark =
      mode === 'dark' ||
      (mode !== 'light' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (isDark) document.documentElement.classList.add('dark');
    if (mode === 'light' || mode === 'dark') {
      var color = isDark ? '#0b0f17' : '#eceef2';
      var metas = document.querySelectorAll('meta[name="theme-color"]');
      for (var i = 0; i < metas.length; i++) {
        metas[i].setAttribute('content', color);
      }
    }
  } catch (e) {}
})();
