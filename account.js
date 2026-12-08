"use strict";
// Browser-only demo profiles. Replace this adapter with a hosted authentication/database
// service before production. Never store real passwords or payment details in localStorage.
const ChefAccounts=(()=>{
 const STORE='yes-chef-demo-profiles-v1', ACTIVE='yes-chef-demo-active-v1';
 const LIMITS={free:5,plus:25,premium:Infinity};
 const empty=()=>({id:'guest',name:'Guest',tier:'free',diet:'none',exclusions:[],favorites:[]});
 const read=()=>{try{return JSON.parse(localStorage.getItem(STORE)||'[]')}catch{return []}};
 const write=profiles=>localStorage.setItem(STORE,JSON.stringify(profiles));
 const current=()=>read().find(p=>p.id===localStorage.getItem(ACTIVE))||empty();
 const save=changes=>{const p=current();if(p.id==='guest')return false;const all=read();const i=all.findIndex(x=>x.id===p.id);if(i<0)return false;all[i]={...all[i],...changes};write(all);return true};
 const create=name=>{name=String(name||'').trim().slice(0,40);if(!name)return false;const profiles=read();const id='local-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);profiles.push({...empty(),id,name});write(profiles);localStorage.setItem(ACTIVE,id);return true};
 const switchTo=id=>{if(id!=='guest'&&!read().some(p=>p.id===id))return;localStorage.setItem(ACTIVE,id==='guest'?'':id);sessionStorage.setItem('yes-chef-return-tab','account');location.reload()};
 const favorites=()=>current().favorites||[];
 const toggleFavorite=meal=>{const p=current();if(p.id==='guest')return {ok:false,message:'Create a demo profile in Account to save favorites.'};const id=String(meal.idMeal||meal.id);const fav=favorites();if(fav.includes(id)){save({favorites:fav.filter(x=>x!==id)});return {ok:true,message:'Removed from favorites.'}}if(fav.length>=LIMITS[p.tier])return {ok:false,message:`${p.tier} allows ${LIMITS[p.tier]} favorites.`};save({favorites:[...fav,id]});return {ok:true,message:'Added to favorites.'}};
 const matches=(meal,terms)=>{const text=(meal.ingredients||[]).join(' ').toLowerCase()+' '+String(meal.title||meal.strMeal||'').toLowerCase();return terms.some(term=>{const t=String(term).trim().toLowerCase();if(!t)return false;return new RegExp('(^|[^a-z])'+t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:s|es)?([^a-z]|$)','i').test(text)})};
 // Conservative ingredient-text screening; never a guarantee of dietary safety.
 // Match animal-derived ingredients even when the recipe is categorized as vegetarian.
 const animal=[
  'beef','veal','steak','brisket','chicken','turkey','duck','goose','poultry',
  'pork','bacon','ham','prosciutto','pancetta','lard','sausage','chorizo',
  'pepperoni','salami','gelatin','gelatine','rennet','meat','bone broth',
  'fish','fishes','seafood','shellfish','salmon','tuna','shrimp','prawn',
  'anchovy','anchovies','anchov','sardine','sardines','cod','haddock',
  'tilapia','trout','halibut','catfish','mackerel','herring','pollock',
  'snapper','bass','flounder','mahi','swordfish','scallop','scallops',
  'oyster','oysters','clam','clams','mussel','mussels','crab','lobster',
  'squid','calamari','octopus','crawfish','crayfish','fish sauce',
  'oyster sauce','shrimp paste','bonito','dashi','worcestershire',
  'chicken stock','beef stock','fish stock','chicken broth','beef broth',
  'fish broth','bone stock','meat stock','meat broth'
 ];
 const nonVegan=[...animal,'egg','milk','cream','cheese','butter','yogurt','honey','ghee','whey','casein','mayonnaise','parmesan'];
 const gluten=['wheat','flour','bread','breadcrumb','pasta','spaghetti','macaroni','noodle','semolina','couscous','bulgur','barley','rye','malt','seitan','soy sauce','teriyaki','tortilla','cracker','panko','farro','orzo','beer','oat'];
 const allows=meal=>{const p=current();if(matches(meal,p.exclusions||[]))return false;const diet=p.diet;if(diet==='none')return true;return !matches(meal,diet==='vegan'?nonVegan:diet==='vegetarian'?animal:gluten)};
 const refresh=()=>{const p=current();const picker=document.getElementById('account-picker');if(!picker)return;picker.replaceChildren();for(const a of [empty(),...read()]){const o=document.createElement('option');o.value=a.id;o.textContent=a.name;picker.append(o)}picker.value=p.id;document.getElementById('account-tier').value=p.tier;document.getElementById('account-diet').value=p.diet;document.getElementById('account-exclusions').value=(p.exclusions||[]).join(', ');const count=document.getElementById('favorite-count');count.textContent=`(${favorites().length}/${Number.isFinite(LIMITS[p.tier])?LIMITS[p.tier]:'∞'})`;const host=document.getElementById('account-favorites');host.replaceChildren();if(!favorites().length){host.textContent='No favorites yet.';return}const ul=document.createElement('ul');const data=window.ChefRecipeLookup||new Map();for(const id of favorites()){const recipe=data.get(String(id));const li=document.createElement('li');const link=document.createElement('a');link.textContent=recipe?.title||`Recipe ${id}`;if(recipe?.url){link.href=recipe.url;link.target='_blank';link.rel='noopener noreferrer'}li.append(link);const remove=document.createElement('button');remove.type='button';remove.textContent='Remove';remove.addEventListener('click',()=>{toggleFavorite({idMeal:id});refresh();if(typeof renderCalendar==='function')renderCalendar()});li.append(remove);ul.append(li)}host.append(ul)};
 const init=()=>{document.getElementById('account-picker').addEventListener('change',e=>switchTo(e.target.value));document.getElementById('account-create').addEventListener('click',()=>{if(create(document.getElementById('account-name').value)){sessionStorage.setItem('yes-chef-return-tab','account');location.reload();}else document.getElementById('account-message').textContent='Enter a display name.'});document.getElementById('account-save').addEventListener('click',()=>{if(!save({diet:document.getElementById('account-diet').value,exclusions:document.getElementById('account-exclusions').value.split(',').map(x=>x.trim()).filter(Boolean)})){document.getElementById('account-message').textContent='Create a profile first.';return}document.getElementById('exclude-input').value=current().exclusions.join(', ');document.getElementById('account-message').textContent='Saved! These settings apply to both generation buttons.';refresh()});document.getElementById('account-tier').addEventListener('change',e=>{if(!save({tier:e.target.value})){e.target.value='free';document.getElementById('account-message').textContent='Create a profile first.'}refresh()});document.getElementById('exclude-input').value=(current().exclusions||[]).join(', ');const p=current();document.getElementById('ingredient-input').value=p.preferredIngredients||'';refresh()};
 return {current,save,allows,toggleFavorite,favorites,refresh,init};
})();
