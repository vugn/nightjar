;(function () {
  try {
    if (localStorage.getItem('nightjar-theme') === 'dark') {
      document.documentElement.classList.add('dark')
    }
  } catch {}
})()
