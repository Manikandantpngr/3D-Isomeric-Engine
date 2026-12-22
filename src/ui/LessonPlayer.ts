import { lessonText, nodeText } from '../core/helpers';
import type { LessonState } from '../core/LessonDirector';
import type { LessonStep } from '../core/types';
import { icon } from './icons';
import { getQuizBank, type QuizQuestion } from './curriculum';
import { escapeText, tx, type UiContext } from './uiContext';
import { objectivesFor } from './hddGlossaryTa';

export class LessonPlayer {
  private root: HTMLElement;
  private showQuiz = false;
  private quizIdx = 0;
  private quizScore = 0;
  private answeredIdx: number | null = null;
  private quizFinished = false;
  private quizQuestions: QuizQuestion[] = [];
  private lastManifestId = '';
  private lastStepsRef: LessonStep[] | null = null;
  private lastRenderSig = '';
  private offs: (() => void)[] = [];

  constructor(private ctx: UiContext) {
    this.root = document.getElementById('tab-lesson')!;
    this.root.addEventListener('click', (e) => this.onClick(e));

    this.offs.push(this.ctx.engine.lesson.onChange((s) => this.render(s)));
    this.offs.push(this.ctx.engine.events.on('lessonlistchange', () => this.render(this.ctx.engine.lesson.getState())));
    this.offs.push(this.ctx.engine.events.on('manifest', () => {
      this.resetQuiz();
      this.render(this.ctx.engine.lesson.getState());
    }));
    this.offLangRender();

    // Lightweight progress bar ticker (no DOM rebuild):
    setInterval(() => this.updateProgressDom(), 180);
  }

  private offLangRender(): void {
    this.offs.push(this.ctx.engine.events.on('languagechange', () => this.render(this.ctx.engine.lesson.getState(), true)));
  }

  private resetQuiz(): void {
    this.quizIdx = 0;
    this.quizScore = 0;
    this.answeredIdx = null;
    this.quizFinished = false;
    this.showQuiz = false;
    this.quizQuestions = [];
  }

  startLesson(index = 0): void {
    this.showQuiz = false;
    this.ctx.openTab('lesson');
    this.ctx.engine.lesson.start(index);
    this.ctx.telemetryMarkStart?.();
    this.render(this.ctx.engine.lesson.getState(), true);
  }

  private onClick(e: MouseEvent): void {
    const el = e.target as HTMLElement;
    const find = (s: string) => el.closest<HTMLElement>(s);
    if (find('#btn-close-quiz')) {
      this.showQuiz = false;
      this.render(this.ctx.engine.lesson.getState(), true);
      return;
    }

    if (find('#btn-start-lesson') || find('#btn-lesson-replay')) {
      this.startLesson(0);
      return;
    }
    const goRoadmap = find('[data-roadmap-index]')?.dataset.roadmapIndex;
    if (goRoadmap !== undefined) {
      this.startLesson(Number(goRoadmap) || 0);
      return;
    }
    if (find('#btn-lesson-prev')) {
      this.ctx.engine.lesson.previous();
      return;
    }
    if (find('#btn-lesson-next')) {
      this.ctx.engine.lesson.next();
      return;
    }
    if (find('#btn-lesson-playpause')) {
      this.ctx.engine.lesson.toggle();
      return;
    }
    if (find('#btn-lesson-exit')) {
      this.ctx.engine.lesson.stop();
      this.ctx.engine.getCalloutOverlay().setFilter(null);
      return;
    }
    const gotoDot = find('[data-lesson-goto]')?.dataset.lessonGoto;
    if (gotoDot !== undefined) {
      this.ctx.engine.lesson.goTo(Number(gotoDot));
      return;
    }
    const focusChip = find('[data-lesson-focus]')?.dataset.lessonFocus;
    if (focusChip) {
      this.ctx.engine.lesson.pause();
      this.ctx.engine.select([focusChip], { primaryId: focusChip });
      return;
    }
    if (find('#btn-open-quiz')) {
      this.showQuiz = true;
      if (!this.quizQuestions.length) this.quizQuestions = getQuizBank(this.ctx.engine.manifest!, this.ctx.engine.lessonSteps, this.ctx.getLang());
      this.render(this.ctx.engine.lesson.getState(), true);
      return;
    }
    if (find('#btn-quiz-retry')) {
      const keepVisible = true;
      this.quizIdx = 0; this.quizScore = 0; this.answeredIdx = null; this.quizFinished = false;
      this.showQuiz = keepVisible;
      this.quizQuestions = getQuizBank(this.ctx.engine.manifest!, this.ctx.engine.lessonSteps, this.ctx.getLang());
      this.render(this.ctx.engine.lesson.getState(), true);
      return;
    }
    const qOpt = find('[data-quiz-opt]')?.dataset.quizOpt;
    if (qOpt !== undefined && this.answeredIdx === null && !this.quizFinished) {
      const choice = Number(qOpt);
      const q = this.quizQuestions[this.quizIdx];
      this.answeredIdx = choice;
      if (choice === q.answerIndex) this.quizScore += 1;
      this.render(this.ctx.engine.lesson.getState(), true);
      return;
    }
    if (find('#btn-quiz-next')) {
      if (this.quizIdx < this.quizQuestions.length - 1) {
        this.quizIdx += 1;
        this.answeredIdx = null;
      } else {
        this.quizFinished = true;
        const pct = this.quizQuestions.length ? Math.round((this.quizScore / this.quizQuestions.length) * 100) : 100;
        const m = this.ctx.engine.manifest;
        this.ctx.engine.telemetry.track(
          'http://adlnet.gov/expapi/verbs/scored',
          'checkpoint-quiz',
          m?.id || 'asset-lesson',
          this.ctx.getLang() === 'ta' ? 'அறிவுச் சோதனை' : 'Lesson checkpoint quiz',
          { completion: true, success: pct >= 60, score: { raw: pct, min: 0, max: 100, scaled: pct / 100 } },
        );
        this.ctx.engine.telemetry.recordCompleted(Math.max(1, this.ctx.engine.lesson.getState().elapsedTotal), pct);
      }
      this.render(this.ctx.engine.lesson.getState(), true);
      return;
    }
  }

  private updateProgressDom(): void {
    const s = this.ctx.engine.lesson.getState();
    if (!s.active || this.showQuiz) return;
    const fill = this.root.querySelector<HTMLElement>('.lesson-progress-fill');
    if (fill) fill.style.width = `${Math.round(s.progress * 100)}%`;
  }

  render(s: LessonState = this.ctx.engine.lesson.getState(), force = false): void {
    const m = this.ctx.engine.manifest;
    if (!m) { this.root.innerHTML = ''; return; }
    const steps = this.ctx.engine.lessonSteps;
    if (steps !== this.lastStepsRef || m.id !== this.lastManifestId) {
      this.lastStepsRef = steps;
      this.lastManifestId = m.id;
      this.quizQuestions = getQuizBank(m, steps, this.ctx.getLang());
      this.showQuiz = false;
      this.quizIdx = 0; this.quizScore = 0; this.answeredIdx = null; this.quizFinished = false;
    }
    // Refresh quiz language on language switch while keeping position/score:
    const prevLangTag = this.root.dataset.quizLang;
    const lang = this.ctx.getLang();
    if (prevLangTag !== lang) {
      this.root.dataset.quizLang = lang;
      this.quizQuestions = getQuizBank(m, steps, lang);
    }
    const stepsSig = steps.map((x) => x.id).join(',');
    let sig: string;
    if (this.showQuiz) {
      sig = `quiz|${m.id}|${lang}|${this.quizIdx}|${this.answeredIdx}|${this.quizFinished}|${this.quizScore}|${this.quizQuestions.length}`;
    } else if (s.active && s.step) {
      sig = `active|${m.id}|${lang}|${s.index}|${s.total}|${s.playing}|${stepsSig}`;
    } else {
      sig = `idle|${m.id}|${lang}|${s.completed}|${stepsSig}`;
    }
    if (!force && sig === this.lastRenderSig) {
      this.updateProgressDom();
      return;
    }
    this.lastRenderSig = sig;

    const title = lang === 'ta' ? (m.metadata?.taTitle || m.title) : m.title;
    const dur = Math.round(steps.reduce((a, st) => a + st.durationSec, 0) / 60 * 10) / 10;

    const heroHtml = `<div class="lesson-hero" lang="${lang}">
      <div class="hero-kicker">${escapeText(tx(this.ctx, 'heroKicker'))}</div>
      <h2>${escapeText(this.isHddTitle(m.title) ? tx(this.ctx, 'lessonHeroTitle') : title)}</h2>
      <p>${escapeText(tx(this.ctx, this.isHddTitle(m.title) ? 'lessonHeroBody' : 'lessonHeroBodyAuto'))}</p>
      <button type="button" class="lesson-start-btn" id="btn-start-lesson">
        ${icon('play', 15)}<span>${escapeText(tx(this.ctx, 'startLesson'))}</span>
      </button>
    </div>`;

    const quizBtnHtml = `<div style="margin-top:10px"><button type="button" class="secondary-btn" id="btn-open-quiz" style="width:100%">
      ${icon('help', 14)}<span>${escapeText(tx(this.ctx, 'quizTitle'))}</span>
    </button></div>`;

    if (this.showQuiz) {
      this.root.innerHTML = `<div class="quiz-top-bar" style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
          <span class="plain-section-label" style="margin:0">${escapeText(tx(this.ctx, 'quizTitle'))}</span>
          <button type="button" class="secondary-btn" id="btn-close-quiz" style="padding:4px 9px;font-size:11px">${escapeText(lang === 'ta' ? 'பாடம்' : 'Back to lesson')}</button>
        </div>
        ${this.renderQuizHtml()}`;
      return;
    }

    if (s.active && s.step) {
      const st = s.step;
      this.root.innerHTML = `<div lang="${lang}" id="lesson-autopilot-view">
        <div class="autopilot-card">
          <div class="autopilot-top">
            <span class="autopilot-step-label">${escapeText(lang === 'ta' ? `படிநிலை ${s.index + 1} / ${s.total}` : `Step ${s.index + 1} of ${s.total}`)}</span>
            <span class="autopilot-mode-pill ${s.playing ? '' : 'paused'}">${s.playing ? '● ' : '❚❚ '}${escapeText(s.playing ? tx(this.ctx, 'autopilot') : tx(this.ctx, 'pausedLabel'))}</span>
          </div>
          <div class="lesson-progress-track"><div class="lesson-progress-fill" style="width:${Math.round(s.progress * 100)}%"></div></div>
          <div class="lesson-time-row">${escapeText(`${st.durationSec}s · ${steps.length} steps · ~${dur} min`)}</div>

          <div class="lesson-kicker">${escapeText(lessonText(st, 'kicker', lang))}</div>
          <h3 class="lesson-title">${escapeText(lessonText(st, 'title', lang))}</h3>
          <p class="lesson-narration">${escapeText(lessonText(st, 'narration', lang))}</p>
          <div class="lesson-fact-card">
            <div class="lesson-fact-title">${icon('sparkles', 13)} ${escapeText(tx(this.ctx, 'didYouKnow'))}</div>
            <p>${escapeText(lessonText(st, 'fact', lang))}</p>
          </div>

          <div class="lesson-control-row">
            <button type="button" class="lesson-ctrl-btn" id="btn-lesson-prev">${icon('prev', 13)} ${escapeText(tx(this.ctx, 'prevStep'))}</button>
            <button type="button" class="lesson-ctrl-btn primary" id="btn-lesson-playpause">
              ${icon(s.playing ? 'pause' : 'play', 13)} ${escapeText(s.playing ? tx(this.ctx, 'pauseLesson') : tx(this.ctx, 'playLesson'))}
            </button>
            <button type="button" class="lesson-ctrl-btn" id="btn-lesson-next">${escapeText(tx(this.ctx, 'nextStep'))} ${icon('next', 13)}</button>
          </div>

          <div class="lesson-dots-row">
            ${steps.map((_, i) => `<button type="button" class="lesson-dot-btn ${i === s.index ? 'active' : ''}" data-lesson-goto="${i}" aria-label="${escapeText(`Step ${i + 1}`)}">${i + 1}</button>`).join('')}
          </div>

          ${st.view.focusIds?.length ? `<div class="lesson-related">
            <div class="lesson-related-title">${escapeText(tx(this.ctx, 'relatedParts'))}</div>
            ${st.view.focusIds.map((id) => {
              const nd = m.nodes.find((n) => n.id === id);
              return nd ? `<button type="button" class="lesson-related-chip" data-lesson-focus="${escapeText(id)}">${escapeText(nodeText(nd, 'name', lang))}</button>` : '';
            }).join('')}
          </div>` : ''}

          <button type="button" class="lesson-exit-link" id="btn-lesson-exit">${escapeText(tx(this.ctx, 'exitLesson'))}</button>
        </div>
      </div>
      <div class="plain-section-label">${escapeText(tx(this.ctx, 'roadmapLabel'))}</div>
      ${this.renderRoadmap(steps, s.index)}`;
      return;
    }

    const completedBanner = s.completed ? this.renderCompleteCard(s) : '';
    this.root.innerHTML = `<div lang="${lang}">
      ${heroHtml}
      ${s.completed ? '' : `<div class="plain-section-label">${escapeText(tx(this.ctx, 'roadmapLabel'))}</div>`}
      ${completedBanner}
      ${this.renderRoadmap(steps, -1)}
      <div class="objectives-box">
        <div class="objectives-title">${icon('checkCircle', 14)} ${escapeText(tx(this.ctx, 'whatYouWillLearn'))}</div>
        ${objectivesFor(m, steps, lang).map((o) => `<div class="objective-item"><span class="objective-check">✓</span><span>${escapeText(o)}</span></div>`).join('')}
      </div>
      ${quizBtnHtml}
    </div>`;
  }

  private isHddTitle(t: string): boolean {
    return this.ctx.isHddManifest() || /hard disk/i.test(t);
  }

  private renderCompleteCard(s: LessonState): string {
    void s;
    const hasScore = this.quizFinished;
    const pct = this.quizQuestions.length ? Math.round((this.quizScore / this.quizQuestions.length) * 100) : 0;
    return `<div class="complete-card" id="lesson-complete-card" lang="${this.ctx.getLang()}" style="margin-bottom:12px">
      <div class="complete-medal">${icon('checkCircle', 30)}</div>
      <h3>${escapeText(tx(this.ctx, 'completeTitle'))}</h3>
      <p>${escapeText(tx(this.ctx, 'completeBody'))}</p>
      ${hasScore ? `<div class="score-pill" id="lesson-score-pill">${escapeText(tx(this.ctx, 'quizScoreLabel'))}: ${pct}% (${this.quizScore}/${this.quizQuestions.length})</div>` : ''}
      <div class="autonomy-actions-row" style="justify-content:center">
        <button type="button" class="secondary-btn" id="btn-lesson-replay">${icon('prev', 13)} ${escapeText(tx(this.ctx, 'replayBtn'))}</button>
        ${!this.showQuiz ? `<button type="button" class="secondary-btn" id="btn-open-quiz">${escapeText(tx(this.ctx, 'quizTitle'))}</button>` : ''}
      </div>
    </div>`;
  }

  private renderRoadmap(steps: LessonStep[], currentIndex: number): string {
    return `<div>${steps.map((st, i) => `<button type="button" class="roadmap-card" data-roadmap-index="${i}" style="${i === currentIndex ? 'border-color:#f4744c;background:#fff5ef' : ''}" lang="${this.ctx.getLang()}">
      <span class="roadmap-num">${String(i + 1).padStart(2, '0')}</span>
      <span class="roadmap-body">
        <span class="roadmap-title">${escapeText(lessonText(st, 'title', this.ctx.getLang()))}</span>
        <span class="roadmap-kicker">${escapeText(lessonText(st, 'kicker', this.ctx.getLang()))}</span>
      </span>
      <span class="roadmap-dur">${st.durationSec}s</span>
    </button>`).join('')}</div>`;
  }

  private renderQuizHtml(): string {
    if (!this.quizQuestions.length) return '';
    const q = this.quizQuestions[Math.min(this.quizIdx, this.quizQuestions.length - 1)];
    const lang = this.ctx.getLang();

    if (this.quizFinished) {
      const pct = Math.round((this.quizScore / this.quizQuestions.length) * 100);
      return `<div class="complete-card" id="quiz-result-card" lang="${lang}">
        <div class="complete-medal">${icon('sparkles', 28)}</div>
        <div class="score-pill" id="quiz-final-score" style="font-size:15px;padding:7px 15px">${escapeText(tx(this.ctx, 'quizScoreLabel'))}: ${pct}%</div>
        <p>${escapeText(lang === 'ta' ? `${this.quizQuestions.length} கேள்விகளில் ${this.quizScore} சரியானவை! உங்கள் மதிப்பெண் ${pct}% மட்டும் பதிவு செய்யப்பட்டது.` : `You answered ${this.quizScore} of ${this.quizQuestions.length} correctly (${pct}%). This score was logged to local telemetry.`)}</p>
        <div class="autonomy-actions-row" style="justify-content:center">
          <button type="button" class="secondary-btn" id="btn-quiz-retry">${icon('prev', 13)} ${escapeText(lang === 'ta' ? 'சோதனையை மீண்டும்' : 'Retake quiz')}</button>
          <button type="button" class="secondary-btn" id="btn-lesson-replay">${escapeText(tx(this.ctx, 'replayBtn'))}</button>
        </div>
      </div>`;
    }

    const answered = this.answeredIdx !== null;
    const isRight = this.answeredIdx === q.answerIndex;
    return `<div class="quiz-box" id="quiz-active-card" lang="${lang}" style="background:#fff;border:1px solid #e5e4dd;border-radius:12px;padding:12px">
      <div style="font-family:var(--mono);font-size:9.5px;color:#828d9c;display:flex;justify-content:space-between">
        <span>${lang === 'ta' ? `கேள்வி ${this.quizIdx + 1} / ${this.quizQuestions.length}` : `Question ${this.quizIdx + 1} of ${this.quizQuestions.length}`}</span>
        <span>${escapeText(tx(this.ctx, 'quizScoreLabel'))}: ${this.quizScore}</span>
      </div>
      <p style="font-size:12.3px;font-weight:650;line-height:1.48;color:#1e2c40;margin:8px 0 10px">${escapeText(q.question)}</p>
      <div class="quiz-options" style="display:flex;flex-direction:column;gap:6px">
        ${q.options.map((opt, idx) => {
          let bg = '#fbfaf7', border = '#e2e1da', color = '#2d3b4f';
          if (answered) {
            if (idx === q.answerIndex) { bg = '#e9f8f2'; border = '#34c08e'; color = '#116452'; }
            else if (idx === this.answeredIdx) { bg = '#fef2f2'; border = '#f87171'; color = '#991b1b'; }
          }
          return `<button type="button" class="quiz-opt" data-quiz-opt="${idx}" ${answered ? 'disabled' : ''} style="text-align:left;padding:9px 10px;border-radius:8px;border:1.5px solid ${border};background:${bg};color:${color};font-size:11.5px;line-height:1.42;cursor:${answered ? 'default' : 'pointer'};font-family:inherit">
            <strong style="margin-right:5px">${String.fromCharCode(65 + idx)}.</strong> ${escapeText(opt)}
          </button>`;
        }).join('')}
      </div>
      ${answered ? `<div class="fact-box" style="margin-top:10px;background:${isRight ? '#ecfdf5' : '#fff7ed'};border-left-color:${isRight ? '#10b981' : '#f59e0b'}" id="quiz-feedback">
        <div class="fact-box-head" style="color:${isRight ? '#047857' : '#b45309'}">${isRight ? '✓ ' : '✗ '}${escapeText(isRight ? tx(this.ctx, 'correctMsg') : tx(this.ctx, 'wrongMsg'))}</div>
        <p style="color:#3d4b3e">${escapeText(q.explanation)}</p>
      </div>
      <button type="button" class="lesson-start-btn" id="btn-quiz-next" style="margin-top:11px">
        ${escapeText(this.quizIdx < this.quizQuestions.length - 1 ? tx(this.ctx, 'nextQuestion') : tx(this.ctx, 'finishQuiz'))}
      </button>` : `<p style="font-size:10px;color:#8a94a2;margin:9px 0 0">${escapeText(tx(this.ctx, 'quizSubmitNote'))}</p>`}
    </div>`;
  }
}

// Augment context for optional helper without changing main UiContext contract:
declare module './uiContext' {
  interface UiContext {
    telemetryMarkStart?: () => void;
  }
}
