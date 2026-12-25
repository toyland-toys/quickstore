// Contact details and app links, set by the team in Admin > Settings.
// Pages work without them: anything not set stays hidden.
fetch('/api/site').then(r => r.ok ? r.json() : null).then(site => {
  if (!site) return;
  const phone = (site.support_whatsapp || '').replace(/[^0-9]/g, '');
  const links = {
    email: site.support_email && ['mailto:' + site.support_email, site.support_email],
    whatsapp: phone && ['https://wa.me/' + phone, 'WhatsApp ' + site.support_whatsapp],
    app_store: site.app_store_url && [site.app_store_url, 'App Store'],
    play_store: site.play_store_url && [site.play_store_url, 'Google Play'],
  };
  document.querySelectorAll('[data-site]').forEach(a => {
    const link = links[a.dataset.site];
    if (!link || !/^(https:\/\/|mailto:)/.test(link[0])) return;
    a.href = link[0]; a.textContent = link[1]; a.hidden = false;
  });
  const has = keys => keys.some(k => links[k]);
  document.querySelectorAll('[data-without]').forEach(e => { e.hidden = has(e.dataset.without.split(' ')); });
}).catch(() => {});
