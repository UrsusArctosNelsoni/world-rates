// Comparison windows for major shocks. Dates describe the window used by the monitor.
const nber='https://www.nber.org/research/data/us-business-cycle-expansions-and-contractions';
const codace='https://portalibre.fgv.br/sites/default/files/2020-06/brazilian-economic-cycle-dating-committee-announcement-on-06_29_2020.pdf';
const mxCycles='https://comitefechadocicloseconomicos.mx/wp-content/uploads/2022/08/CFCEM___Comunicado_1___Nota_t_cnica.pdf';
const events=[
  ['greek-programmes','2010–18 Greek sovereign debt assistance programmes','2010-05','2018-08','greece','https://www.esm.europa.eu/assistance/greece/explainer-esm-and-efsf-financial-assistance-greece'],
  ['mitch','1998 Hurricane Mitch','1998-10','1998-12','honduras','https://www.imf.org/external/np/loi/111598.htm'],
  ['frontier','1969–85 Gibraltar border closure and restrictions','1969-06','1985-02','gibraltar','https://www.ministryforheritage.gi/heritage-and-antiquities/franco-dictatorship-and-its-impact-on-gibraltar-1939-1985-1560'],
  ['bvi-hurricanes','2017 hurricane damage','2017-09','2017-12','british-virgin-islands','https://gov.vg/recovery-and-development-agency'],
  ['floods','1995–96 floods and food supply crisis','1995-07','1996-12','north-korea','https://openknowledge.fao.org/handle/20.500.14283/w0051e'],
  ['kosovo-conflict','1999 Kosovo conflict and reconstruction','1999-01','1999-12','kosovo','https://thedocs.worldbank.org/en/doc/2264af7ccad619c442a8980cc1fc4171-0350082021/original/data-ksv.pdf'],
  ['earthquake','1999 Chi-Chi earthquake','1999-09','1999-12','taiwan','https://www.dgbas.gov.tw/News_Content.aspx?n=4500&s=2710'],
  ['us-1980','1980 U.S. recession','1980-01','1980-07','united-states',nber],
  ['us-1981','1981–82 U.S. recession','1981-07','1982-11','united-states',nber],
  ['mx-debt','1982 Mexican debt crisis','1982-08','1983-12','mexico','https://www.federalreservehistory.org/essays/latin-american-debt-crisis'],
  ['us-1990','1990–91 U.S. recession','1990-07','1991-03','united-states',nber],
  ['tequila','1994–95 Peso crisis · Efecto Tequila','1994-12','1995-12','mexico','https://www.dallasfed.org/research/economics/2022/0712'],
  ['real','1999 Brazilian real devaluation','1999-01','1999-12','brazil','https://www.elibrary.imf.org/view/journals/002/1999/097/article-A001-en.xml'],
  ['dotcom','2000–01 Dot-com bust','2000-03','2001-12','Global market shock','https://www.frbsf.org/research-and-insights/publications/economic-letter/2001/06/the-stock-market-what-a-difference-a-year-makes/'],
  ['us-2001','2001 U.S. recession','2001-03','2001-11','united-states',nber],
  ['financial','2008–09 Global financial crisis','2008-01','2009-12','Global crisis','https://documents1.worldbank.org/curated/en/540431468340882762/pdf/GEP2009ForecastUpdate.pdf'],
  ['br-recession','2014–16 Brazilian recession','2014-04','2016-12','brazil',codace],
  ['pandemic','2020 COVID-19 shock','2020-01','2020-12','Global recession','https://blogs.worldbank.org/en/opendata/understanding-depth-2020-global-recession-5-charts']
];
const localCycles={
  mexico:[
    ['1981-12','1983-06'],['1985-10','1986-12'],['1994-12','1995-05'],
    ['2000-10','2002-01'],['2008-07','2009-05'],['2019-06','2020-05']
  ],
  brazil:[
    ['1981-01','1983-03'],['1987-07','1988-12'],['1989-07','1992-03'],['1995-04','1995-09'],
    ['1998-01','1999-03'],['2001-04','2001-12'],['2003-01','2003-06'],['2008-10','2009-03']
  ],
  'united-states':[['2007-12','2009-06'],['2020-02','2020-04']]
};
for(const [slug,windows] of Object.entries(localCycles)){
  for(const [start,end] of windows){
    const years=start.slice(0,4)+(start.slice(0,4)===end.slice(0,4)?'':'–'+end.slice(2,4));
    const name=slug==='mexico'?'Mexican':slug==='brazil'?'Brazilian':'U.S.';
    events.push([slug+'-'+start,years+' '+name+' recession',start,end,slug,slug==='mexico'?mxCycles:slug==='brazil'?codace:nber]);
  }
}
export function countryEvents(slug){
  return events.filter(e=>e[4]===slug || e[4].startsWith('Global')).sort((a,b)=>a[2].localeCompare(b[2])).map(([id,name,start,end,scope,url])=>({id,name,start,end,scope:scope===slug?'Domestic episode':scope,url}));
}
