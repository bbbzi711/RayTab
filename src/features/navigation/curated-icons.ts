import { cnBrandSvgs, type BrandSvgEntry } from './cn-brand-svg';
import { googleSvg, bingSvg } from './search-brand-svg';
import {
  type SimpleIcon,
  siAlibabacloud,
  siAlibabadotcom,
  siAlipay,
  siAngular,
  siApple,
  siBaidu,
  siBilibili,
  siBitbucket,
  siBluesky,
  siChinarailway,
  siClaude,
  siCloudflare,
  siCsdn,
  siDazhongdianping,
  siDeepseek,
  siDiscord,
  siDji,
  siDocker,
  siDouban,
  siDoubanread,
  siDribbble,
  siDropbox,
  siDuckduckgo,
  siFacebook,
  siGitee,
  siGithub,
  siGitlab,
  siGmail,
  siGo,
  siGooglecalendar,
  siGoogledocs,
  siGoogledrive,
  siGooglegemini,
  siGooglemaps,
  siGooglemeet,
  siGooglephotos,
  siGoogletranslate,
  siHonor,
  siHuawei,
  siHuggingface,
  siIcloud,
  siInstagram,
  siInternetarchive,
  siJavascript,
  siJuejin,
  siKaggle,
  siKimi,
  siKotlin,
  siKuaishou,
  siLeetcode,
  siLenovo,
  siLinear,
  siMdnwebdocs,
  siMeituan,
  siMihoyo,
  siMinimax,
  siNeteasecloudmusic,
  siNetflix,
  siNetlify,
  siNextdotjs,
  siNodedotjs,
  siNotion,
  siNpm,
  siOppo,
  siPerplexity,
  siPinterest,
  siPixiv,
  siProtonmail,
  siPypi,
  siPython,
  siQq,
  siQwen,
  siReact,
  siReddit,
  siRoblox,
  siRust,
  siSinaweibo,
  siSogou,
  siSoundcloud,
  siSpotify,
  siStackoverflow,
  siSteam,
  siSubstack,
  siSvelte,
  siTailwindcss,
  siTaobao,
  siTelegram,
  siThreads,
  siTiktok,
  siTripdotcom,
  siTwitch,
  siTypescript,
  siUnsplash,
  siV2ex,
  siVercel,
  siVimeo,
  siVite,
  siVivo,
  siVuedotjs,
  siWechat,
  siWeread,
  siWhatsapp,
  siWikipedia,
  siWordpress,
  siX,
  siXiaomi,
  siXiaohongshu,
  siYcombinator,
  siYoutube,
  siZcool,
  siZhihu,
} from 'simple-icons';
import type { WebsiteIconResult } from './site-metadata';

const white = '#ffffff';
const charcoal = '#18181b';
// Keep native padding around 24x24 marks so dense square silhouettes do not
// trigger IconArtwork's full-bleed tile heuristic and touch card edges.
const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="-6 -6 36 36">${body}</svg>`;
const path = (d: string, fill: string) => `<path fill="${fill}" d="${d}"/>`;
const figma = svg(
  path('M12 8H8a4 4 0 0 1 0-8h4z', '#f24e1e') +
    path('M12 0h4a4 4 0 0 1 0 8h-4z', '#ff7262') +
    path('M12 16H8a4 4 0 0 1 0-8h4z', '#a259ff') +
    '<circle cx="16" cy="12" r="4" fill="#1abcfe"/>' +
    path('M12 16v4a4 4 0 1 1-4-4z', '#0acf83'),
);
const alipayTile: BrandSvgEntry = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0.2 0.1 23.6 23.8"><rect x="0" y="0" width="24" height="24" fill="#1677ff"/><rect x="3" y="2.5" width="21" height="18" fill="#ffffff"/>${path(siAlipay.path, '#1677ff')}</svg>`,
  '#1677ff',
];

// The first closed contour on these marks is the surrounding tile. Keep its
// initial move so subsequent relative moves still start at the correct point.
const cutouts = new Set([
  siZhihu,
  siTypescript,
  siJavascript,
  siYcombinator,
  siNpm,
  siMeituan,
  siDazhongdianping,
  siTelegram,
  siSpotify,
  siReddit,
  siGitee,
  siWeread,
  siPixiv,
  siXiaomi,
]);
function glyph(icon: SimpleIcon) {
  // NetEase places the circular backdrop last.
  if (icon === siNeteasecloudmusic) return icon.path.slice(0, icon.path.lastIndexOf('M'));
  return cutouts.has(icon) ? icon.path.replace(/^(M[\d. -]+)[^z]+z/i, '$1') : icon.path;
}

// Overlay the component colors inside the maintained silhouette. All pixels
// outside the mark remain transparent when the user changes the card color.
function googleArtwork(mark: SimpleIcon): string | undefined {
  const blue = '#4285f4',
    red = '#ea4335',
    yellow = '#fbbc04',
    green = '#34a853';
  const clipped = (outline: string, base: string, ...layers: string[]) =>
    `<defs><clipPath id="mark"><path d="${outline}"/></clipPath></defs>` +
    `<g clip-path="url(#mark)">${path('M0 0h24v24H0z', base)}${layers.join('')}</g>`;
  if (mark === siGmail)
    return clipped(
      mark.path,
      red,
      path('M0 7.64 5.455 11.73V24H0z', blue),
      path('M0 0h5.455v11.73L0 7.64z', '#c5221f'),
      path('M18.545 0H24v24h-5.455z', green),
      path('M18.545 0H24v7.64l-5.455 4.09z', yellow),
    );
  if (mark === siGoogledrive)
    return clipped(
      mark.path,
      blue,
      path('M0 0h15.9L3 24H0z', green),
      path('M7.4 0H24v15.4h-8.4z', yellow),
    );
  if (mark === siGooglemaps) {
    // These five color regions each begin with an absolute move.
    return mark.path
      .split(/(?=M)/)
      .map((d, i) => path(d, [green, yellow, '#1a73e8', blue, red][i]))
      .join('');
  }
  if (mark === siGooglemeet)
    return clipped(
      mark.path,
      blue,
      path('M0 0h19v6l-5.5 4.6V7.9H0z', yellow),
      path('M0 7.9V0h5.7v7.9z', red),
      path('M5.8 16h7.8v-3.8L24 3v21H5.8z', green),
    );
  if (mark === siGooglecalendar)
    return clipped(
      mark.path,
      blue,
      path('M18.316 5.684H24V24h-5.684z', yellow),
      path('M5.684 18.316h12.632V24H5.684z', green),
      path('M18.316 18.316H24V24h-5.684z', red),
      path('M18.316 0H24v5.684h-5.684z', '#1967d2'),
    );
  if (mark === siGooglephotos)
    return clipped(
      mark.path.split(/z(?=m)/i)[0] + 'z',
      blue,
      path('M0 0h12v12H0z', yellow),
      path('M12 0h12v12H12z', red),
      path('M0 12h12v12H0z', green),
    );
  if (mark === siGooglegemini)
    return (
      '<defs><linearGradient id="gemini" x2="1" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#4989f5"/><stop offset="1" stop-color="#b976b8"/></linearGradient></defs>' +
      path(mark.path, 'url(#gemini)')
    );
  return undefined;
}

const whiteApps = new Set([
  siYoutube,
  siNotion,
  siWikipedia,
  siGmail,
  siGoogledrive,
  siGoogledocs,
  siGooglemaps,
  siGooglecalendar,
  siGooglemeet,
  siGooglephotos,
  siGoogletranslate,
  siGooglegemini,
]);
const darkInk = new Set([siMeituan, siHuggingface, siJavascript, siZcool]);
const sites = new Map<string, readonly [SimpleIcon | BrandSvgEntry | string, string?]>([
  ['google.com', [googleSvg, 'Google']],
  ['bing.com', [bingSvg, '必应']],
  ['figma.com', [figma, 'Figma']],
  // AI
  ['chatgpt.com', [cnBrandSvgs.openai, 'ChatGPT']],
  ['platform.openai.com', [cnBrandSvgs.openai, 'OpenAI']],
  ['yuanbao.tencent.com', [cnBrandSvgs.yuanbao, '腾讯元宝']],
  ['chatglm.cn', [cnBrandSvgs.zhipu, '智谱清言']],
  ['bigmodel.cn', [cnBrandSvgs.zhipu, '智谱开放平台']],
  ['yiyan.baidu.com', [cnBrandSvgs.wenxin, '文心一言']],
  ['hunyuan.tencent.com', [cnBrandSvgs.hunyuan, '腾讯混元']],
  ['kimi.com', [siKimi, 'Kimi']],
  ['kimi.moonshot.cn', [siKimi, 'Kimi']],
  ['tongyi.aliyun.com', [siQwen, '通义千问']],
  ['chat.qwen.ai', [siQwen, 'Qwen']],
  ['qianwen.com', [siQwen, '通义千问']],
  ['minimaxi.com', [siMinimax, 'MiniMax']],
  ['hailuoai.com', [siMinimax, '海螺 AI']],
  // China daily-use: video, music, reading, community, life, cloud, office
  ['douyin.com', [siTiktok, '抖音']],
  ['youku.com', [cnBrandSvgs.youku, '优酷']],
  ['ixigua.com', [cnBrandSvgs.xigua, '西瓜视频']],
  ['douyu.com', [cnBrandSvgs.douyu, '斗鱼']],
  ['huya.com', [cnBrandSvgs.huya, '虎牙']],
  ['ximalaya.com', [cnBrandSvgs.ximalaya, '喜马拉雅']],
  ['xiaoyuzhoufm.com', [cnBrandSvgs.xiaoyuzhou, '小宇宙']],
  ['weread.qq.com', [siWeread, '微信读书']],
  ['read.douban.com', [siDoubanread, '豆瓣阅读']],
  ['pixiv.net', [siPixiv, 'Pixiv']],
  ['mihoyo.com', [siMihoyo, '米哈游']],
  ['toutiao.com', [cnBrandSvgs.toutiao, '今日头条']],
  ['hupu.com', [cnBrandSvgs.hupu, '虎扑']],
  ['dongqiudi.com', [cnBrandSvgs.dongqiudi, '懂球帝']],
  ['okjike.com', [cnBrandSvgs.jike, '即刻']],
  ['web.okjike.com', [cnBrandSvgs.jike, '即刻']],
  ['zsxq.com', [cnBrandSvgs.zsxq, '知识星球']],
  ['wx.zsxq.com', [cnBrandSvgs.zsxq, '知识星球']],
  ['lofter.com', [cnBrandSvgs.lofter, 'LOFTER']],
  ['maimai.cn', [cnBrandSvgs.maimai, '脉脉']],
  ['gotokeep.com', [cnBrandSvgs.keep, 'Keep']],
  ['alipay.com', [alipayTile, '支付宝']],
  ['12306.cn', [siChinarailway, '铁路 12306']],
  ['kyfw.12306.cn', [siChinarailway, '铁路 12306']],
  ['trip.com', [siTripdotcom, 'Trip.com']],
  ['sogou.com', [siSogou, '搜狗']],
  ['pan.baidu.com', [cnBrandSvgs.baidupan, '百度网盘']],
  ['alipan.com', [cnBrandSvgs.alipan, '阿里云盘']],
  ['aliyundrive.com', [cnBrandSvgs.alipan, '阿里云盘']],
  ['pan.quark.cn', [cnBrandSvgs.quark, '夸克网盘']],
  ['feishu.cn', [cnBrandSvgs.feishu, '飞书']],
  ['larksuite.com', [cnBrandSvgs.feishu, 'Lark']],
  ['dingtalk.com', [cnBrandSvgs.dingtalk, '钉钉']],
  ['work.weixin.qq.com', [cnBrandSvgs.wecom, '企业微信']],
  ['iconfont.cn', [cnBrandSvgs.iconfont, 'Iconfont']],
  ['js.design', [cnBrandSvgs.jsdesign, '即时设计']],
  ['mastergo.com', [cnBrandSvgs.mastergo, 'MasterGo']],
  ['canva.com', [cnBrandSvgs.canva, 'Canva']],
  ['canva.cn', [cnBrandSvgs.canva, 'Canva 可画']],
  ['outlook.live.com', [cnBrandSvgs.outlook, 'Outlook']],
  ['outlook.office.com', [cnBrandSvgs.outlook, 'Outlook']],
  ['apple.com', [siApple, 'Apple']],
  ['apple.com.cn', [siApple, 'Apple']],
  ['icloud.com', [siIcloud, 'iCloud']],
  ['icloud.com.cn', [siIcloud, 'iCloud']],
  ['mi.com', [siXiaomi, '小米']],
  ['xiaomi.com', [siXiaomi, '小米']],
  ['huawei.com', [siHuawei, '华为']],
  ['vmall.com', [siHuawei, '华为商城']],
  ['dji.com', [siDji, '大疆']],
  ['oppo.com', [siOppo, 'OPPO']],
  ['vivo.com.cn', [siVivo, 'vivo']],
  ['honor.com', [siHonor, '荣耀']],
  ['lenovo.com.cn', [siLenovo, '联想']],
  ['github.com', [siGithub]],
  ['gitlab.com', [siGitlab]],
  ['gitee.com', [siGitee, '码云']],
  ['bitbucket.org', [siBitbucket]],
  ['stackoverflow.com', [siStackoverflow]],
  ['developer.mozilla.org', [siMdnwebdocs, 'MDN']],
  ['npmjs.com', [siNpm, 'npm']],
  ['typescriptlang.org', [siTypescript]],
  ['javascript.com', [siJavascript]],
  ['react.dev', [siReact]],
  ['vuejs.org', [siVuedotjs]],
  ['vite.dev', [siVite]],
  ['nodejs.org', [siNodedotjs]],
  ['nextjs.org', [siNextdotjs]],
  ['svelte.dev', [siSvelte]],
  ['angular.dev', [siAngular]],
  ['python.org', [siPython]],
  ['rust-lang.org', [siRust]],
  ['go.dev', [siGo]],
  ['kotlinlang.org', [siKotlin]],
  ['tailwindcss.com', [siTailwindcss]],
  ['pypi.org', [siPypi]],
  ['docker.com', [siDocker]],
  ['hub.docker.com', [siDocker, 'Docker Hub']],
  ['cloudflare.com', [siCloudflare]],
  ['vercel.com', [siVercel]],
  ['netlify.com', [siNetlify]],
  ['linear.app', [siLinear]],
  ['ycombinator.com', [siYcombinator]],
  ['news.ycombinator.com', [siYcombinator, 'Hacker News']],
  ['leetcode.com', [siLeetcode]],
  ['leetcode.cn', [siLeetcode, '力扣']],
  ['bilibili.com', [siBilibili, '哔哩哔哩']],
  ['music.163.com', [siNeteasecloudmusic, '网易云音乐']],
  ['xiaohongshu.com', [siXiaohongshu, '小红书']],
  ['weibo.com', [siSinaweibo, '微博']],
  ['weixin.qq.com', [siWechat, '微信']],
  ['wechat.com', [siWechat, '微信']],
  ['mp.weixin.qq.com', [cnBrandSvgs.gongzhonghao, '微信公众平台']],
  ['juejin.cn', [siJuejin, '稀土掘金']],
  ['csdn.net', [siCsdn, 'CSDN']],
  ['zhihu.com', [siZhihu, '知乎']],
  ['douban.com', [siDouban, '豆瓣']],
  ['v2ex.com', [siV2ex]],
  ['qq.com', [siQq, '腾讯网']],
  ['taobao.com', [siTaobao, '淘宝']],
  ['aliyun.com', [siAlibabacloud, '阿里云']],
  ['alibaba.com', [siAlibabadotcom, 'Alibaba']],
  ['kuaishou.com', [siKuaishou, '快手']],
  ['meituan.com', [siMeituan, '美团']],
  ['dianping.com', [siDazhongdianping, '大众点评']],
  ['zcool.com.cn', [siZcool, '站酷']],
  ['baidu.com', [siBaidu, '百度']],
  ['deepseek.com', [siDeepseek, 'DeepSeek']],
  ['chat.deepseek.com', [siDeepseek, 'DeepSeek']],
  ['claude.ai', [siClaude]],
  ['perplexity.ai', [siPerplexity]],
  ['huggingface.co', [siHuggingface]],
  ['kaggle.com', [siKaggle]],
  ['youtube.com', [siYoutube]],
  ['notion.so', [siNotion]],
  ['notion.com', [siNotion]],
  ['wikipedia.org', [siWikipedia, '维基百科']],
  ['en.wikipedia.org', [siWikipedia, 'Wikipedia']],
  ['zh.wikipedia.org', [siWikipedia, '维基百科']],
  ['mail.google.com', [siGmail]],
  ['drive.google.com', [siGoogledrive, 'Google 云端硬盘']],
  ['docs.google.com', [siGoogledocs, 'Google 文档']],
  ['maps.google.com', [siGooglemaps, 'Google 地图']],
  ['calendar.google.com', [siGooglecalendar, 'Google 日历']],
  ['meet.google.com', [siGooglemeet, 'Google Meet']],
  ['photos.google.com', [siGooglephotos, 'Google 相册']],
  ['translate.google.com', [siGoogletranslate, 'Google 翻译']],
  ['gemini.google.com', [siGooglegemini, 'Gemini']],
  ['discord.com', [siDiscord]],
  ['spotify.com', [siSpotify]],
  ['open.spotify.com', [siSpotify]],
  ['telegram.org', [siTelegram]],
  ['web.telegram.org', [siTelegram]],
  ['reddit.com', [siReddit]],
  ['x.com', [siX]],
  ['twitter.com', [siX, 'X']],
  ['duckduckgo.com', [siDuckduckgo]],
  ['pinterest.com', [siPinterest]],
  ['instagram.com', [siInstagram]],
  ['facebook.com', [siFacebook]],
  ['threads.com', [siThreads]],
  ['whatsapp.com', [siWhatsapp]],
  ['bsky.app', [siBluesky]],
  ['twitch.tv', [siTwitch]],
  ['netflix.com', [siNetflix]],
  ['tiktok.com', [siTiktok]],
  ['vimeo.com', [siVimeo]],
  ['soundcloud.com', [siSoundcloud]],
  ['store.steampowered.com', [siSteam, 'Steam']],
  ['roblox.com', [siRoblox]],
  ['dribbble.com', [siDribbble]],
  ['unsplash.com', [siUnsplash]],
  ['substack.com', [siSubstack]],
  ['wordpress.com', [siWordpress]],
  ['dropbox.com', [siDropbox]],
  ['mail.proton.me', [siProtonmail]],
  ['archive.org', [siInternetarchive]],
]);
export const curatedHostnames = () => sites.keys();

const isBrandEntry = (value: SimpleIcon | BrandSvgEntry | string): value is BrandSvgEntry =>
  Array.isArray(value);

export function curatedIcon(website: URL): WebsiteIconResult | undefined {
  const host = website.hostname.replace(/^www\./, '');
  const entry = sites.get(host);
  if (!entry) return;
  const [mark, name] = entry;
  let background = white;
  let artwork: string;
  if (typeof mark === 'string') {
    artwork = mark;
  } else if (isBrandEntry(mark)) {
    [artwork, background] = mark;
  } else {
    const brand = '#' + mark.hex.toLowerCase();
    const onWhite = whiteApps.has(mark);
    background = onWhite
      ? white
      : mark === siReact
        ? '#20232a'
        : mark === siGithub || brand === '#000000'
          ? charcoal
          : brand;
    const ink = onWhite || mark === siReact ? brand : darkInk.has(mark) ? charcoal : white;
    artwork = svg((onWhite && googleArtwork(mark)) || path(glyph(mark), ink));
  }
  return {
    title: name ?? (typeof mark === 'string' || isBrandEntry(mark) ? host : mark.title),
    icon: new Blob([artwork], { type: 'image/svg+xml' }),
    iconBackground: { mode: 'color', color: background },
    iconSource: { kind: 'curated', url: website.origin },
  };
}
