import { createDistantFeed, TSUNAMI_LEVELS, forecastHeight } from './hazards.js';
import { createTsunamiFeed } from './tsunami-feed.js';
import { displayObservationTime } from './observations.js';
export function mountHazards({ environment = window, document = environment.document, fetcher = fetch, background = false,
  onFocusDistant = () => {}, onDistantChange = () => {}, onTsunamiChange = () => {} } = {}) {
  const $ = id => document.getElementById(id);
  const write = (id, value) => { if ($(id).textContent !== value) $(id).textContent = value; };
  const node = (tag, value, className = '') => {
    const element = document.createElement(tag); element.textContent = value;
    if (className) element.className = className;
    return element;
  };
  let distant = null;
  const tsunami = createTsunamiFeed({ environment, fetcher, background,
    onStatus(phase, text) {
      write('tsunamiFeedStatus', text); $('tsunamiFeedStatus').dataset.phase = phase;
    },
    onData(view) {
      const snapshot = view.snapshot;
      onTsunamiChange(view);
      $('tsunamiCard').dataset.level = view.level;
      $('tsunamiCard').dataset.expired = String(view.expired);
      $('tsunamiBanner').dataset.level = view.level;
      document.body.dataset.qwTsunami = view.state;
      document.body.dataset.qwTsunamiVerified = String(view.verified);
      write('tsunamiTitle', view.label); write('tsunamiBannerTitle', view.label);
      const issued = !view.expired && snapshot?.report ? `発表：${displayObservationTime(snapshot.report.time)} JST` : '発表時刻：未確認';
      write('tsunamiReportTime', view.expired ? '' : issued);
      $('tsunamiReportTime').hidden = view.expired;
      $('tsunamiOfficialDetails').hidden = view.expired;
      if (view.expired) $('tsunamiOfficialDetails').open = false;
      write('tsunamiValidity', view.verified
        ? `配信の信頼期限内（${displayObservationTime(new Date(snapshot.validUntil).toISOString())} JSTまで）`
        : view.expired ? '期限切れの詳細は非表示です。現在の発表状況は公式情報で確認してください。'
          : '表示内容は最終受信情報です。現在の有効性は未確認です。');
      write('tsunamiBannerDetail', view.verified
        ? `${snapshot.areas.filter(area => TSUNAMI_LEVELS[area.level].rank > 0).length}区域 ／ ${issued}`
        : snapshot ? '最終受信情報・現況未確認。公式の津波情報を確認してください。' : '津波の発表状況を確認しています。');
      const rows = (view.expired ? [] : snapshot?.areas || []).map(area => {
        const row = document.createElement('li'); row.dataset.level = view.verified ? area.level : 'unknown';
        row.appendChild(node('strong', `${area.name}：${TSUNAMI_LEVELS[area.level].label}`));
        if (TSUNAMI_LEVELS[area.level].rank > 0) {
          row.appendChild(node('p', `予想高さ：${forecastHeight(area.maxWave)}`));
          const first = area.firstWave;
          const wording = [...new Set([first?.text, first?.condition].filter(Boolean))].join(' ');
          row.appendChild(node('p', `第1波（予想）：${first?.time ? `${displayObservationTime(first.time)} JST ` : ''}${wording || (!first?.time ? '到達予想時刻不明' : '')}`));
        }
        return row;
      });
      $('tsunamiAreas').replaceChildren(...rows);
      write('tsunamiOfficialText', view.expired ? '' : snapshot?.text || '発表文をまだ確認できません。');
      $('tsunamiBanner').hidden = !snapshot || view.expired;
    }
  });
  const distantFeed = createDistantFeed({ fetcher,
    onStatus(phase, text) { write('distantFeedStatus', text); $('distantFeedStatus').dataset.phase = phase; },
    onData(report) {
      distant = report; onDistantChange(report);
      document.body.dataset.qwDistant = report.cancelled ? 'cancelled' : 'received';
      write('distantTitle', report.cancelled ? '遠地地震情報の取消' : report.name);
      write('distantReportTime', `発表：${displayObservationTime(report.issued)} JST`);
      write('distantDetails', report.cancelled ? 'この遠地地震情報は取り消されました。'
        : `発生：${displayObservationTime(report.origin)} JST ／ M${report.magnitude ?? '不明'} ／ ${report.depth === null ? '深さ不明' : `深さ${report.depth}km`}`);
      write('distantOfficialText', [report.headline, report.comment].filter(Boolean).join('\n\n') || '補足情報なし');
      $('distantFocus').disabled = report.cancelled || !report.position;
    }
  });
  $('distantFocus').addEventListener('click', () => {
    if (distant && !distant.cancelled && distant.position) onFocusDistant(distant);
  });
  environment.addEventListener('pagehide', () => tsunami.stop());
  environment.addEventListener('pageshow', event => { if (event.persisted) tsunami.start(); });
  tsunami.start();
  return {
    updateDistant: list => distantFeed.update(list),
    distantUnavailable() {
      write('distantFeedStatus', '遠地地震一覧を取得できません・表示中は最終受信情報');
      $('distantFeedStatus').dataset.phase = 'error';
    }
  };
}
