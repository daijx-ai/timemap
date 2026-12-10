import {AppError} from './amap.mjs';

export function sdkConfig(readConfig) {
  const config=readConfig();
  if(!config.jsKey||!config.securityCode)throw new AppError('交互地图还需要 Web 端（JS API）Key 和安全密钥，请在地图设置中补充。','JS_MAP_NOT_CONFIGURED',503);
  // The domain-restricted JS Key is public by design. The security code stays on the server.
  return {key:config.jsKey,version:'2.0',serviceHost:'/_AMapService'};
}

const endpoints=new Map([
  ['/v4/map/styles','https://webapi.amap.com'],
  ['/v4/maps','https://restapi.amap.com'],
  ['/v4/config','https://restapi.amap.com'],
  ['/v3/log/init','https://restapi.amap.com'],
]);

export function sdkProxyTarget(input,config) {
  if(!config.jsKey||!config.securityCode)throw new AppError('交互地图尚未配置。','JS_MAP_NOT_CONFIGURED',503);
  const original=new URL(input,'http://localhost');
  const pathname=original.pathname.replace(/^\/_AMapService/,'');
  const host=endpoints.get(pathname);
  if(!host)throw new AppError('不支持此地图服务请求。','SDK_PATH_DENIED',404);
  if(original.searchParams.get('key')&&original.searchParams.get('key')!==config.jsKey)throw new AppError('地图 Key 不匹配。','SDK_KEY_MISMATCH',403);
  const callback=original.searchParams.get('callback');
  if(callback&&!/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(callback))throw new AppError('地图回调参数无效。','SDK_BAD_CALLBACK',400);
  const url=new URL(pathname,host);
  url.search=original.search;
  url.searchParams.set('key',config.jsKey);
  url.searchParams.set('jscode',config.securityCode);
  return url;
}

export async function proxySdk(input,readConfig,fetcher=(...a)=>fetch(...a),origin='http://localhost') {
  const config=readConfig(),url=sdkProxyTarget(input,config);
  let response;
  try {response=await fetcher(url,{signal:AbortSignal.timeout(15000),redirect:'manual',headers:{Referer:origin+'/'}});}
  catch {throw new AppError('交互地图服务暂时不可达，请稍后重试。','SDK_UNAVAILABLE',502);}
  if(!response.ok)throw new AppError('交互地图服务返回错误。','SDK_UNAVAILABLE',502);
  const type=response.headers.get('content-type')||'application/json';
  if(!/json|javascript|text\//.test(type))throw new AppError('交互地图返回了不支持的内容。','SDK_RESPONSE_INVALID',502);
  let body=await response.text();
  // Provider errors may echo request parameters. Never forward the private security code.
  body=body.replaceAll(config.securityCode,'[redacted]');
  return {type,body};
}
