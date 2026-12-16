---
title: 每日信息
description: 公历与希吉来历日期、斋月倒计时，以及精确到当前村庄的天气 — 汇总在一个页面。
head:
  - - link
    - rel: preconnect
      href: https://fonts.googleapis.com
  - - link
    - rel: preconnect
      href: https://fonts.gstatic.com
      crossorigin: ''
  - - link
    - rel: stylesheet
      href: https://fonts.googleapis.com/css2?family=Inter:wght@400..600&display=swap
---

<div class="ww-ld-stage">
<h1 class="ww-ld-title">每日信息</h1>
<p class="ww-ld-lead">今天的日期与斋月倒计时，外加精确到当前村庄的天气。</p>
<div class="ww-ld-grid">
<DatePanel />
<WeatherPanel />
</div>
<h2 class="ww-ld-h2">数据来源</h2>
<table class="ww-ld-table">
<thead><tr><th>面板</th><th>来源</th><th>说明</th></tr></thead>
<tbody>
<tr><td>日期</td><td><a href="https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl">浏览器日历（Intl）</a></td><td>公历与希吉来历；希吉来历可能与官方宣布相差 ±1 天</td></tr>
<tr><td>天气</td><td><a href="https://open-meteo.com/">Open-Meteo</a></td><td>约 1 公里分辨率（村级精度）</td></tr>
</tbody>
</table>
<p class="ww-ld-note">每次打开页面都会刷新数据。天气会自动使用您的设备位置；若不可用，则使用泗水的位置。</p>
</div>
