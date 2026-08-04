const tabs = await browser.tabs.query({});
return { tabCount: tabs.length, ua: navigator.userAgent.slice(0, 60) };
