const addPage = new URL('add.html', location.href).href;
// The page goes after "#", which browsers do not send to the server (add.js).
// No "%" in this source: browsers percent-decode javascript: URLs.
const code = `javascript:(()=>{window.open(${JSON.stringify(addPage)}+'#url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title),'_blank','popup,noreferrer,width=480,height=680')})()`;

const link = document.getElementById('bookmarklet');
// CSP stops the link from running on this page; it is only here to be dragged.
link.href = code;
link.addEventListener('click', (event) => event.preventDefault());
document.getElementById('code').value = code;
