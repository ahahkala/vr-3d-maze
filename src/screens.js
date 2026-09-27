import { Panel, INK } from './ui.js';
import { formatTime } from '../shared/maze.js';

const fmtInt = (n) => Math.round(n).toLocaleString('en-US');

function boardRows(p, rows, { top, step, cols }) {
  rows.forEach((r, i) => {
    const y = top + i * step;
    if (r.you) {
      p.roundRect(24, y - step * 0.62, p.W - 48, step * 0.86, 14);
      p.ctx.fillStyle = 'rgba(126,232,255,0.12)';
      p.ctx.fill();
    }
    const color = i === 0 ? INK.gold : r.you ? INK.accent : INK.text;
    cols.forEach(([x, get, align = 'left', size = 30, weight = 500, c]) => {
      p.text(get(r), x, y, { size, weight, color: c ?? color, align, maxWidth: align === 'left' ? 330 : undefined });
    });
  });
}

export function createScreens(game) {
  const screens = {};

  screens.title = new Panel({
    width: 1.1, height: 0.22, resolution: 1100,
    draw(p) {
      p.text('L U M E N', p.W / 2, 120, { size: 118, weight: 700, align: 'center', spacing: 10 });
      p.text('carry the light to the heart of the cube', p.W / 2, 190, { size: 30, color: INK.muted, align: 'center', spacing: 3 });
    },
  });

  screens.menu = new Panel({
    width: 0.86, height: 0.6, resolution: 1100,
    draw(p) {
      const level = game.selectedLevel;
      const info = game.levelInfo(level);
      const best = game.profile.best(level);
      p.background();

      p.text('PILOT', 50, 72, { size: 24, color: INK.muted, spacing: 4 });
      p.text(game.profile.name, 50, 122, { size: 44, weight: 700, spacing: 2, maxWidth: 560 });
      p.button('edit', 630, 52, 170, 76, 'EDIT', { size: 28, onClick: () => game.shell?.editName() });
      p.button('name', 814, 52, 236, 76, 'RANDOM', { size: 28, onClick: () => game.rerollName() });
      p.line(40, 160, p.W - 40, 160);

      p.button('m10', 50, 196, 120, 104, '−10', { size: 32, disabled: level <= 1, onClick: () => game.selectLevel(level - 10) });
      p.button('m1', 184, 196, 120, 104, '◀', { size: 36, disabled: level <= 1, onClick: () => game.selectLevel(level - 1) });
      p.text('LEVEL', p.W / 2, 214, { size: 24, color: INK.muted, align: 'center', spacing: 6 });
      p.text(fmtInt(level), p.W / 2, 294, { size: 86, weight: 700, align: 'center' });
      p.button('p1', 796, 196, 120, 104, '▶', { size: 36, onClick: () => game.selectLevel(level + 1) });
      p.button('p10', 930, 196, 120, 104, '+10', { size: 32, onClick: () => game.selectLevel(level + 10) });

      p.text(`${info.size}×${info.size}×${info.size} cube  ·  route ${info.shortest} cells  ·  par ${formatTime(info.par)}`,
        p.W / 2, 356, { size: 28, color: INK.muted, align: 'center' });
      p.text(best ? `Your best ${formatTime(best.timeMs)}  ·  ${fmtInt(best.points)} pts` : 'Not cleared yet',
        p.W / 2, 402, { size: 28, color: best ? INK.gold : INK.faint, align: 'center' });

      const next = game.profile.highestCleared + 1;
      p.button('play', 50, 440, 490, 132, `PLAY LEVEL ${fmtInt(level)}`, { primary: true, size: 40, onClick: () => game.play(level) });
      p.button('continue', 560, 440, 490, 132, next === 1 ? 'START AT LEVEL 1' : `CONTINUE · L${fmtInt(next)}`, {
        size: 34, disabled: next === level, onClick: () => game.play(next),
      });
      sessionRow(p, 604);
      p.text(game.api.online === false ? 'offline — scores saved on this device' : 'online leaderboards',
        p.W / 2, 740, { size: 22, color: INK.faint, align: 'center', spacing: 2 });
    },
  });

  // In the headset: switch VR ⇄ AR and exit. On a flat screen: enter VR / AR when available.
  function sessionRow(p, y, { x = 50, w = p.W - 100, h = 96, size = 32 } = {}) {
    const shell = game.shell;
    const support = shell?.support ?? {};
    const half = (w - 20) / 2;
    if (game.xrMode) {
      const inAR = game.xrMode === 'immersive-ar';
      p.button('switch', x, y, half, h, inAR ? 'SWITCH TO VR' : 'SWITCH TO AR', {
        size, disabled: !shell?.canSwitch, onClick: () => shell.switchMode(),
      });
      p.button('exit', x + half + 20, y, half, h, inAR ? 'EXIT AR' : 'EXIT VR', { size, onClick: () => shell.exit() });
    } else {
      p.button('enter-vr', x, y, half, h, 'ENTER VR', { size, disabled: !(support.vr || support.ar), onClick: () => shell.enter('immersive-vr') });
      p.button('enter-ar', x + half + 20, y, half, h, 'ENTER AR', { size, disabled: !support.ar, onClick: () => shell.enter('immersive-ar') });
    }
  }

  screens.global = new Panel({
    width: 0.56, height: 0.74, resolution: 720,
    draw(p) {
      p.background();
      p.text('TOP PILOTS', 44, 88, { size: 46, weight: 700, color: INK.accent, spacing: 6 });
      p.text('all levels · best run per level', 44, 130, { size: 24, color: INK.muted });
      p.text('#', 44, 190, { size: 22, color: INK.muted });
      p.text('PILOT', 104, 190, { size: 22, color: INK.muted, spacing: 2 });
      p.text('LVLS', 520, 190, { size: 22, color: INK.muted, align: 'right', spacing: 2 });
      p.text('POINTS', 676, 190, { size: 22, color: INK.muted, align: 'right', spacing: 2 });
      p.line(36, 208, p.W - 36, 208);
      const data = game.boards.global;
      if (!data) {
        p.text('Loading…', p.W / 2, 400, { size: 30, color: INK.muted, align: 'center' });
        return;
      }
      if (!data.top.length) p.text('No pilots yet — be the first.', p.W / 2, 400, { size: 28, color: INK.muted, align: 'center' });
      boardRows(p, data.top, {
        top: 262, step: 60,
        cols: [
          [44, (r) => r.rank, 'left', 28, 500, INK.muted],
          [104, (r) => r.name],
          [520, (r) => r.levels, 'right'],
          [676, (r) => fmtInt(r.points), 'right', 30, 700],
        ],
      });
      p.line(36, 876, p.W - 36, 876);
      const you = data.you;
      p.text(you ? `You  #${you.rank} of ${data.total}  ·  ${fmtInt(you.points)} pts` : 'Clear a level to join the board',
        p.W / 2, 920, { size: 26, color: you ? INK.accent : INK.faint, align: 'center' });
    },
  });

  screens.level = new Panel({
    width: 0.56, height: 0.74, resolution: 720,
    draw(p) {
      p.background();
      const level = game.boardLevel;
      p.text(`LEVEL ${fmtInt(level)}`, 44, 88, { size: 46, weight: 700, color: INK.gold, spacing: 6 });
      p.text('fastest pilots', 44, 130, { size: 24, color: INK.muted });
      p.text('#', 44, 190, { size: 22, color: INK.muted });
      p.text('PILOT', 104, 190, { size: 22, color: INK.muted, spacing: 2 });
      p.text('TIME', 676, 190, { size: 22, color: INK.muted, align: 'right', spacing: 2 });
      p.line(36, 208, p.W - 36, 208);
      const data = game.boards.level;
      if (!data || data.level !== level) {
        p.text('Loading…', p.W / 2, 400, { size: 30, color: INK.muted, align: 'center' });
        return;
      }
      if (!data.top.length) p.text('Unclaimed. Set the record.', p.W / 2, 400, { size: 28, color: INK.muted, align: 'center' });
      boardRows(p, data.top, {
        top: 262, step: 60,
        cols: [
          [44, (r) => r.rank, 'left', 28, 500, INK.muted],
          [104, (r) => r.name],
          [540, (r) => (r.hints ? '✦'.repeat(Math.min(3, r.hints)) : ''), 'right', 22, 500, INK.faint],
          [676, (r) => formatTime(r.timeMs), 'right', 30, 700],
        ],
      });
      p.line(36, 876, p.W - 36, 876);
      const you = data.you;
      p.text(you ? `You  #${you.rank} of ${data.total}  ·  ${formatTime(you.timeMs)}` : `${data.total} pilot${data.total === 1 ? '' : 's'} cleared this level`,
        p.W / 2, 920, { size: 26, color: you ? INK.accent : INK.faint, align: 'center' });
    },
  });

  screens.hud = new Panel({
    width: 0.44, height: 0.1, resolution: 880,
    draw(p) {
      const run = game.run;
      if (!run) return;
      p.background({ radius: 40, alpha: 0.6 });
      p.text(`LEVEL ${fmtInt(run.level)}`, 44, 76, { size: 28, color: INK.muted, spacing: 3 });
      p.text(formatTime(run.elapsedMs), p.W / 2, 124, { size: 84, weight: 700, align: 'center', color: run.started ? INK.text : INK.faint });
      if (run.hints) p.text(`✦ ${run.hints}  +${run.hints * 10}s`, p.W - 44, 76, { size: 28, color: INK.gold, align: 'right' });
      p.text(run.message, p.W / 2, 178, { size: 24, color: INK.muted, align: 'center', maxWidth: p.W - 80 });
    },
  });

  screens.pause = new Panel({
    width: 0.5, height: 0.42, resolution: 800,
    draw(p) {
      p.background();
      p.text('PAUSED', p.W / 2, 110, { size: 60, weight: 700, align: 'center', spacing: 10 });
      p.text('the maze hides while the clock is stopped', p.W / 2, 160, { size: 24, color: INK.muted, align: 'center' });
      p.button('resume', 80, 210, p.W - 160, 110, 'RESUME', { primary: true, size: 38, onClick: () => game.resume() });
      p.button('restart', 80, 345, (p.W - 180) / 2, 100, 'RESTART', { size: 30, onClick: () => game.play(game.run.level) });
      p.button('menu', 100 + (p.W - 180) / 2, 345, (p.W - 180) / 2, 100, 'MENU', { size: 30, onClick: () => game.toMenu() });
      sessionRow(p, 470, { x: 80, w: p.W - 160, h: 90, size: 26 });
      p.text(game.xrMode ? 'B / Y to resume' : 'Esc to resume', p.W / 2, 620, { size: 22, color: INK.faint, align: 'center' });
    },
  });

  screens.result = new Panel({
    width: 0.62, height: 0.62, resolution: 900,
    draw(p) {
      const r = game.result;
      if (!r) return;
      p.background();
      p.text(`LEVEL ${fmtInt(r.level)} CLEARED`, p.W / 2, 90, { size: 44, weight: 700, color: INK.accent, align: 'center', spacing: 6 });
      p.text(formatTime(r.timeMs), p.W / 2, 222, { size: 124, weight: 700, color: INK.gold, align: 'center' });
      const hintText = r.hints ? `incl. ${r.hints} hint${r.hints > 1 ? 's' : ''} (+${r.hints * 10} s)  ·  ` : '';
      p.text(`${hintText}${fmtInt(r.points)} pts`, p.W / 2, 282, { size: 30, color: INK.text, align: 'center' });

      let status;
      if (r.submitting) status = ['Sending to the leaderboard…', INK.muted];
      else if (r.error) status = [`Not ranked: ${r.error}`, INK.bad];
      else if (r.offline) status = ['Offline — saved on this device', INK.muted];
      else if (r.board?.you) status = [`#${r.board.you.rank} of ${r.board.total} pilots on this level`, INK.accent];
      else status = ['', INK.muted];
      p.text(r.personalBest ? '★ New personal best' : r.previousBestMs ? `Personal best ${formatTime(r.previousBestMs)}` : '',
        p.W / 2, 336, { size: 30, weight: 700, color: r.personalBest ? INK.gold : INK.muted, align: 'center' });
      p.text(status[0], p.W / 2, 384, { size: 28, color: status[1], align: 'center', maxWidth: p.W - 80 });

      p.line(40, 420, p.W - 40, 420);
      const rows = r.board?.top?.slice(0, 5) ?? [];
      boardRows(p, rows, {
        top: 474, step: 54,
        cols: [
          [60, (x) => x.rank, 'left', 26, 500, INK.muted],
          [120, (x) => x.name],
          [840, (x) => formatTime(x.timeMs), 'right', 28, 700],
        ],
      });
      p.line(40, 752, p.W - 40, 752);
      if (r.showRecordRoute) p.text('dashed gold line = record route', p.W / 2, 740 - 6, { size: 20, color: INK.faint, align: 'center' });

      p.button('next', 40, 776, 400, 96, 'NEXT LEVEL', { primary: true, size: 36, onClick: () => game.play(r.level + 1) });
      p.button('retry', 460, 776, 190, 96, 'RETRY', { size: 30, onClick: () => game.play(r.level) });
      p.button('menu', 670, 776, 190, 96, 'MENU', { size: 30, onClick: () => game.toMenu() });
    },
  });

  return screens;
}
