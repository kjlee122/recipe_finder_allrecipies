"use strict";
(() => {
  const tabs=[...document.querySelectorAll('.app-tab')];
  const accountButton=document.getElementById('profile-shortcut');
  const panels=[...document.querySelectorAll('[data-panel]')];
  const calendar=document.getElementById('two-week-calendar');
  function showTab(tab){
    tabs.forEach(b=>{const on=b.dataset.tab===tab;b.classList.toggle('is-active',on);b.setAttribute('aria-current',on?'page':'false')});
    panels.forEach(p=>{p.hidden=p.dataset.panel!==(tab.startsWith('week')?'week1':tab)});
    if(/^week[1-4]$/.test(tab)){
      const w=tab.slice(4);calendar.dataset.activeWeek=w;
      document.getElementById('calendar-heading').innerHTML='Week '+w+' <span class="subtle-heading">· Your meal calendar</span>';
    }
    if(tab==='insights'){
      const insights=document.getElementById('plan-analysis');
      if(insights) insights.hidden=false;
      if(typeof renderTwoWeekInsights==='function')renderTwoWeekInsights();
      if(insights) insights.hidden=false;
    }
  }
  tabs.forEach(b=>b.addEventListener('click',()=>showTab(b.dataset.tab)));
  accountButton?.addEventListener('click',()=>showTab('account'));
  const observer=new MutationObserver(()=>{if(calendar.children.length && document.querySelector('[data-panel="plan"]:not([hidden])') && !window.ChefRestoringPlan)showTab('week1')});
  observer.observe(calendar,{childList:true});
  const returnTab=sessionStorage.getItem('yes-chef-return-tab');
  if(returnTab==='account'){showTab('account');sessionStorage.removeItem('yes-chef-return-tab');}
  else showTab('plan');
})();
