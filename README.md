<div align="center">

<img src="shots/icon.png" width="110" alt="FENG MUSIC 图标">

# FENG MUSIC

**为 iPhone 与 Android 打造的免费本地音乐播放器（v1.2.0）**

本地播放 + 联网增强（官方动态封面匹配、艺人/专辑资料、可选 WebDAV 备份）

</div>

## 为什么做这个

在 App Store 和各个软件源里找了很久，也没找到一个**好用又免费**的本地音乐播放器：要么收费订阅，要么广告满天飞，要么连歌词和封面都读不全。

找不到，那就自己做一个。FENG MUSIC 只做一件事：**把本地音乐的核心体验做到位**——导入、整理、歌词、视觉与播放，一个都不能将就；不做会员，不塞广告，不收集或上传你的个人数据。

## 核心功能

- **三大曲库视图**：支持「极简列表（左上角四键扇形快捷菜单）」「无界海报画布」以及全新「**iPod 音乐流（CoverFlow）**」三大完整视图模式；iPod 模式下点击专辑/歌手卡片支持 **3D 翻转** 直接浏览并点播曲目列表，横屏支持 **棱镜卡廊（Prism Ribbon）** 3D 螺旋双面展示
- **动态封面与自适应视觉**：支持自动联网匹配官方动态封面（Apple Music / 酷狗 / Spotify Canvas）或导入用户自备动态视频海报，支持锁屏动态封面；播放页背景与全局高亮色随当前专辑封面实时取色，配合音频能量联动氛围特效与律动波纹
- **导入即识别**：iOS 与 Android 均支持批量导入 MP3 / FLAC / M4A / WAV / OGG / AAC 及同名 `.lrc` 歌词，持久关联本地文件夹，自动读取内嵌封面、内嵌歌词与元数据；内置曲库健康体检与同名多版本最高音质自动折叠
- **歌词是认真的**：支持逐字同步歌词、双语对照与音译切换、歌词偏移 ±10s 微调、站内编辑 LRC；支持横屏巨幕舞台歌词、画中画歌词与 Android 桌面悬浮歌词；内置多种风格歌词分享海报
- **专业音效引擎**：**FENG EQ STUDIO** 五段蜂窝点阵均衡器（实时频谱呼吸 + 官方曲线预设与自定义预设）、空间氛围混响、响度均衡、无缝播放（Gapless）与交叉淡入淡出（Crossfade）
- **专辑与艺人资料**：自动联网补全专辑发行信息、封面与歌手简介（数据来自 MusicBrainz / Wikipedia，结果缓存于本地）
- **桌面小组件**：iOS 与 Android 双端液态玻璃桌面小组件，在桌面即可查看封面、进度并切歌
- **听歌足迹与今日音乐签**：累计听歌次数、聆听时长、单曲循环榜 TOP 20，以及每日从你的本地曲库随机抽取的「今日音乐签」
- **深度 DIY 定制**：支持竖屏/横屏独立主页与播放页壁纸、多种封面形态（动态海报 / 经典圆形 / 圆角 / 黑胶唱片）、iPod 滚轮样式（经典玻璃 / 声波霓虹 / 星际黑洞 / 星轨流光 / 自定义图）及 8 种顶栏歌词退场特效
- **数据完全在自己手里**：曲库、歌单、足迹与自定义设置全部存储在本地；支持本地 JSON 与个人 WebDAV 云端备份/恢复（支持智能合并与可选 AES-256-GCM 密码加密）

### 联网说明

FENG MUSIC 的**核心本地音乐播放、歌词解析、均衡器、足迹统计、DIY 与本地 JSON 备份均可完全离线使用**。以下增强功能会发起直连网络请求（不经由任何开发者自建服务器）：

1. **官方动态封面自动匹配**（可在播放设置中随时关闭）：按曲目/专辑名向 Apple Music、酷狗公开封面接口或用户自填的 Spotify Canvas 接口查询动态封面视频。
2. **专辑与艺人资料补全**：在打开专辑/歌手详情时，向 MusicBrainz 与 Wikipedia 公开 API 查询简介与发行年份并缓存至本地。
3. **WebDAV 备份（可选）**：仅在你手动配置个人 WebDAV 服务器（如坚果云、Alist、Nextcloud、群晖 NAS）并点击上传/恢复或开启定时备份时连接你指定的地址。

## 截图（v1.2.0）

<img src="shots/prism-ribbon.jpg" alt="FENG MUSIC v1.2.0 棱镜卡廊（Prism Ribbon）" width="100%">

<p align="center">横屏 iPod 音乐流：棱镜卡廊（Prism Ribbon）3D 螺旋双面展示</p>

| 棱镜卡廊 · 展开播放卡片 | 横屏动态封面沉浸播放 |
| :---: | :---: |
| <img src="shots/prism-inspect.jpg" width="420"> | <img src="shots/motion-landscape.jpg" width="420"> |
| 居中卡片点击展开即控，支持翻转查词 | 全屏动态封面与自适应流光 |

| 动态封面与四键扇形菜单 | iPod 音乐流深度 DIY |
| :---: | :---: |
| <img src="shots/motion-portrait-fan.jpg" width="300"> | <img src="shots/ipod-diy.jpg" width="300"> |
| 封面取色自适应顶栏与扇形快捷菜单 | 滚轮动效、顶栏歌词退场特效与卡廊样式 |

| 无界海报画布 | 横屏巨幕舞台歌词 |
| :---: | :---: |
| <img src="shots/canvas.jpg" width="300"> | <img src="shots/stage-lyrics.jpg" width="420"> |
| 整个曲库，一面无限滑动的海报墙 | 横屏沉浸大字逐字舞台歌词 |

| FENG EQ STUDIO | 锁屏歌词 |
| :---: | :---: |
| <img src="shots/eq.jpg" width="300"> | <img src="shots/image.png" width="300"> |
| 点阵流光随频谱呼吸，支持空间混响 | 锁屏不解锁，也能看词 |

| 专辑详情 | 歌手 |
| :---: | :---: |
| <img src="shots/album-detail.jpg" width="300"> | <img src="shots/artist.jpg" width="300"> |
| CD 盒主视觉，资料来自 MusicBrainz | 歌手简介与照片自动补全 |

| 歌单 | 今日音乐签 |
| :---: | :---: |
| <img src="shots/playlists.jpg" width="300"> | <img src="shots/fortune.png" width="300"> |
| 多种布局与左滑管理 | 每日一签，从你的曲库里抽一首给你 |

| 听歌足迹 | 歌词分享海报 |
| :---: | :---: |
| <img src="shots/stats.jpg" width="300"> | <img src="shots/share-poster.png" width="300"> |
| 时长、次数与单曲循环榜 | 喜欢的歌词，生成一张海报再分享 |

| 安卓桌面小组件 | 横屏曲库适配 |
| :---: | :---: |
| <img src="shots/android-widget.png" width="300"> | <img src="shots/library-wide.jpg" width="420"> |
| 桌面看封面、进度与切歌 | 横屏侧边 Dock 栏 |

## 体验版

**添加到主屏幕（免安装）**

1. 用 Safari 或者其他浏览器打开：https://suifeng1.cc.cd/radio.html
2. 点底部分享按钮 →「添加到主屏幕」（以 APP 方式）
3. 从桌面打开 FENG MUSIC，导入你的本地音乐文件即可

## 安装（iPhone）

**IPA 自签安装**

提供 IPA 安装包，可自行签名安装到 iPhone：

- 到 [Releases](https://github.com/Feng-Hypert/Feng/releases) 下载最新 IPA
- 用 AltStore / SideStore 等自签工具安装（普通 Apple ID 自签有效期 7 天，到期续签一次即可）
- 支持 TrollStore 的机型可直接永久安装

## 安装（Android）

- 到 [Releases](https://github.com/Feng-Hypert/Feng/releases) 下载最新 APK，直接安装即可
- 首次打开会自动扫描本机音乐库；也可以在「Android 添加音乐」里关联音乐文件夹，同目录 `.lrc` 歌词会自动配对

## 说明

- 公开版专注于本地音乐播放与联网元数据增强（动态封面、专辑与艺人资料），不含第三方在线曲库音源
- 截图中的专辑封面与歌曲信息来自本地音乐文件自带标签，仅作界面演示
- 本项目为个人作品，音乐文件请自行准备

## License

本项目以 [GNU AGPL-3.0](LICENSE) 协议开源。

FENG MUSIC 是为了打破收费束缚而做的 App：任何人都可以免费使用、修改和分发它；并且本仓库及其源代码仅供个人学习、技术交流与非营利测试使用。请勿将其用于商业盈利用途。若因对在线资源的传播、加工或再分发而引发版权纠纷或其他责任，均由使用者自行承担，项目开发者不承担相关责任。但如果你基于它发布改进版本，也必须以同样的协议开源——让这份自由一直传下去。
