// --- Configuration ---
const QUESTIONS_FILE_URL = './src/redwoods_compass_questions_v1.0.json';

// --- State ---
let questions = [];
let answers = {};
let skippedCats = new Set();
let showSub = false;
let activeTip = null;
let visibleQuestions = new Set();
let grouped = {};
let animatedFollowUps = new Set(); // tracks follow-ups that have already played their intro animation

// --- DOM Elements ---
const toggleSubEl = document.getElementById('toggleSub');
const categoriesContainer = document.getElementById('categoriesContainer');
const exportArea = document.getElementById('exportArea');
const resetBtn = document.getElementById('resetBtn');
const nextStepBtn = document.getElementById('nextStepBtn');
const progressText = document.getElementById('progressText');
const progressBar = document.getElementById('progressBar');
const tooltipEl = document.getElementById('tooltip');
const tooltipTextEl = document.getElementById('tooltipText');

// --- Icons (Lucide) ---
const InfoIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4"></path><path d="M12 8h.01"></path></svg>`;
const ChevronDownIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="10" viewBox="4 8 16 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:block"><path d="m6 9 6 6 6-6"></path></svg>`;

// --- Initialize ---
async function init() {
    try {
        const savedState = localStorage.getItem('compassState');
        if (savedState) {
            const state = JSON.parse(savedState);
            answers = state.answers || {};
            skippedCats = new Set(state.skippedCats || []);
            showSub = state.showSub || false;
            if (toggleSubEl) toggleSubEl.checked = showSub;
        }
    } catch (e) {
        console.error('Failed to load saved state:', e);
    }

    try {
        const res = await fetch(QUESTIONS_FILE_URL);
        if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
        const parsedData = await res.json();
        
        parseQuestions(parsedData);
        updateVisibleQuestions();
        render(); // render initial categories
    } catch (e) {
        console.error('Failed to load questions JSON:', e);
        categoriesContainer.innerHTML = `<div class="text-[#875231] p-5 border border-[#875231]/40 rounded-2xl bg-[#875231]/10 mb-4 text-body leading-body"> Failed to load questions. Make sure you are running a local server to avoid CORS issues. Ensure that the questions file is located at '${QUESTIONS_FILE_URL}'.<br><br>Error: ${e.message}</div>`;
    }

    // Event Listeners for global elements
    toggleSubEl.addEventListener('change', (e) => {
        showSub = e.target.checked;
        saveState();
        render();
    });

    // export button is rendered dynamically by updateExportButton()
    if (resetBtn) resetBtn.addEventListener('click', resetAll);

    // Carry the current answers over to the visualization page before navigating
    if (nextStepBtn) nextStepBtn.addEventListener('click', stashResultsForVisualization);

    // Document click to close tooltip if clicking outside
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.info-tip-icon') && !e.target.closest('#tooltip')) {
            setActiveTip(null);
        }
    });

    window.addEventListener('scroll', () => {
        if (activeTip) updateTooltipPosition();
    }, { passive: true });
    
    window.addEventListener('resize', () => {
        if (activeTip) updateTooltipPosition();
    }, { passive: true });
}

function parseQuestions(parsedData) {
    let questionArray = [];
    
    // Check if the data matches the new nested structure
    const isNestedStructure = Array.isArray(parsedData) && parsedData.length > 0 && 'Questions' in parsedData[0];

    if (isNestedStructure) {
        // New nested structure
        parsedData.forEach((category) => {
            const categoryName = category.Category || 'Other';
            const categoryDesc = category.CategoryDescription || '';

            if (Array.isArray(category.Questions)) {
                // Map each question in the category to our internal format
                const categoryQuestions = category.Questions.map((q, idx) => ({
                    id: q.id || `${categoryName.replace(/\s+/g, '-')}-q${idx}`,
                    category: categoryName,
                    subcategory: q.Subcategory || '',
                    question: q.Question || '',
                    description: q.Description || '',
                    infotip: q.Infotip || '',
                    categoryDescription: categoryDesc,
                    showIf: q.showIf,
                    weight: q.weight ?? 1,
                    type: q.type || 'radio',
                }));

                questionArray.push(...categoryQuestions);
            }
        });
    } else {
        // Fall back to the old flat structure for backward compatibility
        questionArray = parsedData.map((q, i) => ({
            id: q.id || `q${i}`,
            category: q.Category ?? 'Other',
            subcategory: q.Subcategory ?? '',
            question: q.Question ?? '',
            description: q.Description ?? '',
            infotip: q.Infotip ?? '',
            categoryDescription: q.CategoryDescription ?? '',
            showIf: q.showIf,
            weight: q.weight ?? 1,
            type: q.type || 'radio',
        }));
    }

    questions = questionArray;

    // Grouping
    grouped = {};
    questions.forEach((q) => {
        if (!grouped[q.category]) {
            grouped[q.category] = { subs: {}, desc: q.categoryDescription || '' };
        }
        grouped[q.category].desc = grouped[q.category].desc || q.categoryDescription || '';
        const subs = grouped[q.category].subs;
        subs[q.subcategory] = subs[q.subcategory] || [];
        subs[q.subcategory].push(q);
    });

}

function updateVisibleQuestions() {
    const visible = new Set();

    // Start with questions that are unconditional (no showIf)
    questions.forEach(q => {
        if (!q.showIf) {
            visible.add(q.id);
        }
    });

    // Then check conditional questions
    questions.forEach(q => {
        if (q.showIf) {
            const parentId = q.showIf.questionId;
            const requiredAnswer = q.showIf.equals;
            const parentAnswer = answers[parentId];

            if (parentAnswer === requiredAnswer) {
                visible.add(q.id);
            } else if (answers[q.id]) {
                // Clear answers for questions that become hidden
                delete answers[q.id];
            }
        }
    });

    // When a follow-up goes hidden, reset its animation state so it re-animates next time it appears
    animatedFollowUps.forEach(id => {
        if (!visible.has(id)) {
            animatedFollowUps.delete(id);
        }
    });

    // Check if visibility changed
    let changed = visible.size !== visibleQuestions.size;
    if (!changed) {
        for (let item of visible) {
            if (!visibleQuestions.has(item)) {
                changed = true;
                break;
            }
        }
    }

    if (changed) {
        visibleQuestions = visible;
        render(); // re-render if visibility changed
    }
}

function calculateProgress() {
    let required = 0;
    let answered = 0;
    
    questions.forEach(q => {
        let isVisible = true;
        if (q.showIf) {
            const parentAnswer = answers[q.showIf.questionId];
            if (parentAnswer !== q.showIf.equals) {
                isVisible = false;
            }
        }
        
        if (isVisible) {
            required++;
            if (answers[q.id]) {
                answered++;
            }
        }
    });

    const progress = required ? Math.round((answered / required) * 100) : 0;
    progressText.textContent = progress;
    progressBar.style.width = `${progress}%`;
}

function getIncompleteCategories() {
    return Object.keys(grouped).filter(cat => {
        if (skippedCats.has(cat)) return false;
        const qsList = Object.values(grouped[cat].subs).flat();
        const visibleQs = qsList.filter(q => visibleQuestions.has(q.id));
        return visibleQs.length === 0 || visibleQs.some(q => !answers[q.id]);
    });
}

function updateExportButton() {
    if (!exportArea) return;
    const incomplete = getIncompleteCategories();

    if (incomplete.length === 0) {
        exportArea.innerHTML = `
            <button id="exportCsvBtn" class="btn-primary w-full sm:w-auto">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                Download your results
            </button>`;
        document.getElementById('exportCsvBtn').addEventListener('click', exportCSV);
    } else {
        const pills = incomplete.map(cat =>
            `<span class="pill pill-neutral">${escapeHtml(cat)}</span>`
        ).join('');
        exportArea.innerHTML = `
            <div class="flex flex-col gap-2.5 py-1 sm:max-w-xs">
                <span class="text-small text-muted italic">Complete or skip all categories to download your results:</span>
                <div class="flex flex-wrap gap-1.5">${pills}</div>
            </div>`;
    }
}

function updateCategoryCounters() {
    const categoryKeys = Object.keys(grouped);
    categoryKeys.forEach(cat => {
        const data = grouped[cat];
        const isSkippedCat = skippedCats.has(cat);
        let totalCatQuestions = 0;
        let answeredCatQuestions = 0;
        const qsList = Object.values(data.subs).flat();
        qsList.forEach(q => {
            if (visibleQuestions.has(q.id)) {
                totalCatQuestions++;
                if (answers[q.id]) {
                    answeredCatQuestions++;
                }
            }
        });
        const isComplete = totalCatQuestions > 0 && totalCatQuestions === answeredCatQuestions;

        const counterContainer = document.querySelector(`.cat-counter[data-cat="${escapeHtml(cat)}"]`);
        if (counterContainer) {
            if (isSkippedCat) {
                counterContainer.innerHTML = `<span class="italic text-muted text-small">Skipped</span>`;
            } else {
                counterContainer.innerHTML = `
                    <span class="pill ${isComplete ? 'pill-complete' : 'pill-neutral'} transition-colors">
                        ${answeredCatQuestions} / ${totalCatQuestions} ${isComplete ? 'Completed' : 'Answered'}
                        ${isComplete ? '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>' : ''}
                    </span>
                `;
            }
        }
    });
    updateExportButton();
}

function setAnswer(id, val) {
    if (val === undefined || val === '') {
        delete answers[id];
    } else {
        answers[id] = val;
    }
    
    saveState();
    updateVisibleQuestions();
    calculateProgress();
    updateCategoryCounters();
    
    // Update DOM manually to avoid full re-render scroll jumps if render wasnt called
    const radios = document.querySelectorAll(`input[type="radio"][name="q_${id}"]`);
    radios.forEach(r => r.checked = (r.value === val));

    const textInput = document.querySelector(`input[type="text"][data-id="${id}"]`);
    if (textInput && textInput !== document.activeElement) {
        textInput.value = (val === 'Skipped' || val === undefined) ? '' : val;
    }
    
    const unskipBtn = document.querySelector(`.skip-btn[data-id="${id}"]`);
    if (unskipBtn) {
        unskipBtn.textContent = val === 'Skipped' ? 'Unskip' : 'Skip';
    }
    
    const qItem = document.getElementById(`qitem_${id}`);
    if (qItem) {
        if (val === 'Skipped') {
            qItem.classList.add('opacity-50');
            if (textInput) textInput.disabled = true;
            radios.forEach(r => r.disabled = true);
        } else {
            qItem.classList.remove('opacity-50');
            if (textInput) textInput.disabled = false;
            radios.forEach(r => r.disabled = false);
        }
    }
}

function toggleSkipQ(id) {
    if (answers[id] === 'Skipped') {
        setAnswer(id, undefined);
    } else {
        setAnswer(id, 'Skipped');
    }
    
    render(); // force render to clean up radio button checked states properly
}

function toggleSkipCat(cat) {
    if (skippedCats.has(cat)) {
        skippedCats.delete(cat);
        const ids = questions.filter(q => q.category === cat).map(q => q.id);
        ids.forEach(id => {
            if (answers[id] === 'Skipped') {
                delete answers[id];
            }
        });
    } else {
        skippedCats.add(cat);
        // Mark unanswered questions as 'Skipped' (so overall progress reflects the
        // skip) without clobbering answers the user already gave in this category.
        const ids = questions.filter(q => q.category === cat).map(q => q.id);
        ids.forEach(id => {
            if (!(id in answers)) {
                answers[id] = 'Skipped';
            }
        });
    }
    saveState();
    updateVisibleQuestions();
    render();
}

function setActiveTip(id, anchorEl = null) {
    activeTip = id;
    if (!id) {
        tooltipEl.classList.add('hidden');
        return;
    }
    
    const q = questions.find(q => q.id === id);
    if (!q) return;

    tooltipTextEl.textContent = q.infotip;
    tooltipEl.classList.remove('hidden');
    
    updateTooltipPosition();
}

function updateTooltipPosition() {
    if (!activeTip) return;
    const anchorEl = document.getElementById(`info_${activeTip}`);
    if (!anchorEl) return;

    const rect = anchorEl.getBoundingClientRect();
    
    tooltipEl.style.top = `${rect.top - 10}px`;
    tooltipEl.style.left = `${rect.left + rect.width / 2 - 100}px`;
}

// --- Render Logic ---
function escapeHtml(unsafe) {
    return (unsafe || '').toString()
         .replace(/&/g, "&amp;")
         .replace(/</g, "&lt;")
         .replace(/>/g, "&gt;")
         .replace(/"/g, "&quot;")
         .replace(/'/g, "&#039;");
}

function renderQuestionItem(q) {
    const answer = answers[q.id];
    const isSkipped = answer === 'Skipped';
    const yesChecked = answer === 'Yes' ? 'checked' : '';
    const noChecked = answer === 'No' ? 'checked' : '';
    const isFollowUp = !!q.showIf;

    // Only animate when the follow-up is newly revealed (not already tracked as visible)
    const isNewlyRevealed = isFollowUp && !animatedFollowUps.has(q.id);
    if (isFollowUp) animatedFollowUps.add(q.id);

    // Follow-up visual treatment: left border, tinted bg, animation only on first reveal
    const followUpClass = isFollowUp
        ? `border-l-2 border-l-action bg-[var(--color-action-tint)]${isNewlyRevealed ? ' followup-question' : ''}`
        : '';
    const followUpBadge = isFollowUp
        ? `<div class="mb-2.5 flex items-center gap-1">
               <span class="inline-flex items-center gap-1 font-ui text-[10px] font-semibold tracking-[0.1em] uppercase px-2 py-0.5 rounded-full bg-selection text-link select-none">
                   <svg xmlns="http://www.w3.org/2000/svg" width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/></svg>
                   Follow-up
               </span>
           </div>`
        : '';

    return `
        <div id="qitem_${q.id}" class="px-5 sm:px-6 py-5 border-b border-divider-soft last:border-b-0 transition-opacity duration-200 ${followUpClass} ${isSkipped ? 'opacity-50' : ''}">
            ${followUpBadge}
            <div class="flex items-start gap-3">
                <span class="flex-1 text-primary text-body leading-body">${escapeHtml(q.question)}</span>
                ${q.infotip ? `
                    <button id="info_${q.id}" class="info-tip-icon" data-id="${q.id}" aria-label="More information">
                        ${InfoIcon}
                    </button>
                ` : ''}
            </div>
            ${q.description ? `<p class="mt-2 text-small leading-body italic text-muted">${escapeHtml(q.description)}</p>` : ''}
            <div class="mt-4 flex gap-4 flex-wrap items-center">
                ${q.type === 'text' ? `
                <input type="text" class="text-input flex-1" data-id="${q.id}" value="${escapeHtml(answer === 'Skipped' ? '' : (answer || ''))}" placeholder="Enter your answer" ${isSkipped ? 'disabled' : ''} />
                ` : `
                <div class="choice-group">
                    <label class="choice">
                        <input type="radio" class="radio-btn" name="q_${q.id}" value="Yes" data-id="${q.id}" ${yesChecked} ${isSkipped ? 'disabled' : ''} />
                        <span>Yes</span>
                    </label>
                    <label class="choice">
                        <input type="radio" class="radio-btn" name="q_${q.id}" value="No" data-id="${q.id}" ${noChecked} ${isSkipped ? 'disabled' : ''} />
                        <span>No</span>
                    </label>
                </div>
                `}
                <button class="skip-btn link-subtle ml-auto" data-id="${q.id}">
                    ${isSkipped ? 'Unskip' : 'Skip'}
                </button>
            </div>
        </div>
    `;
}

function render() {
    let html = '';
    const categoryKeys = Object.keys(grouped);

    categoryKeys.forEach((cat, catIndex) => {
        const data = grouped[cat];
        const isSkippedCat = skippedCats.has(cat);
        
        // Find existing state of toggle (if this was already rendered)
        let isExpanded = catIndex === 0;
        const existingCatBody = document.querySelector(`.cat-container[data-cat="${escapeHtml(cat)}"] .cat-body`);
        if (existingCatBody) {
            isExpanded = !existingCatBody.classList.contains('hidden');
        }
        
        let questionsHtml = '';
        
        if (showSub) {
            for (const [sub, qs] of Object.entries(data.subs)) {
                let subHtml = '';
                let hasVisibleQuestions = false;
                
                if (sub) {
                    subHtml += `<div class="px-5 sm:px-6 py-2.5 bg-canvas font-ui text-[0.72em] font-semibold tracking-[0.1em] uppercase text-secondary border-b border-divider-soft">${escapeHtml(sub)}</div>`;
                }
                
                qs.forEach(q => {
                    const isVisible = visibleQuestions.has(q.id) && !isSkippedCat;
                    if (isVisible) {
                        hasVisibleQuestions = true;
                        subHtml += renderQuestionItem(q);
                    }
                });
                
                if (hasVisibleQuestions) {
                    questionsHtml += subHtml;
                }
            }
        } else {
            const qs = Object.values(data.subs).flat();
            qs.forEach(q => {
                const isVisible = visibleQuestions.has(q.id) && !isSkippedCat;
                if (isVisible) {
                    questionsHtml += renderQuestionItem(q);
                }
            });
        }

        html += `
            <div class="cat-container mb-7" data-cat="${escapeHtml(cat)}">
                <div class="px-5 sm:px-6 py-5 flex flex-col cursor-pointer cat-header-toggle select-none">
                    <div class="flex items-start sm:items-center justify-between gap-4">
                        <div class="min-w-0 flex-1">
                            <h2 class="text-h2 font-heading leading-heading transition-colors ${isSkippedCat ? 'line-through text-muted' : 'text-primary'}">
                                ${escapeHtml(cat)}
                            </h2>
                            <button class="skip-cat-btn link-subtle z-10 mt-2 sm:hidden" data-cat="${escapeHtml(cat)}">
                                ${isSkippedCat ? 'Unskip' : 'Skip'}
                            </button>
                        </div>
                        <div class="flex items-center gap-6 shrink-0">
                            <button class="skip-cat-btn link-subtle z-10 hidden sm:inline-flex" data-cat="${escapeHtml(cat)}">
                                ${isSkippedCat ? 'Unskip' : 'Skip'} Category
                            </button>
                            <span class="toggle-cat-btn flex items-center justify-center w-7 h-7 rounded-full border border-divider-soft text-muted transform transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}">
                                ${ChevronDownIcon}
                            </span>
                        </div>
                    </div>
                    ${data.desc ? `<p class="mt-2.5 text-small leading-body text-secondary italic">${escapeHtml(data.desc)}</p>` : ''}
                </div>
                <div class="cat-body ${isExpanded ? '' : 'hidden'} border-t border-divider-soft">
                    ${questionsHtml}
                </div>
                <div class="px-5 sm:px-6 py-3 border-t border-divider-soft flex justify-between items-center bg-canvas">
                    <span class="font-ui text-[0.68em] font-semibold tracking-[0.1em] uppercase text-muted">Category Status</span>
                    <div class="cat-counter" data-cat="${escapeHtml(cat)}"></div>
                </div>
            </div>
        `;
    });

    categoriesContainer.innerHTML = html;

    calculateProgress();
    updateCategoryCounters();
    attachEventHandlers();
}

function attachEventHandlers() {
    // Radio changes
    const radios = categoriesContainer.querySelectorAll('.radio-btn');
    radios.forEach(r => {
        r.addEventListener('change', (e) => {
            if (e.target.checked) {
                setAnswer(e.target.dataset.id, e.target.value);
            }
        });
    });

    // Text changes
    const textInputs = categoriesContainer.querySelectorAll('.text-input');
    textInputs.forEach(input => {
        input.addEventListener('input', (e) => {
            setAnswer(e.target.dataset.id, e.target.value);
        });
    });

    // Question Skip buttons
    const skipBtns = categoriesContainer.querySelectorAll('.skip-btn');
    skipBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            toggleSkipQ(e.target.dataset.id);
        });
    });

    // Category Skip buttons
    const skipCatBtns = categoriesContainer.querySelectorAll('.skip-cat-btn');
    skipCatBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            toggleSkipCat(e.target.dataset.cat);
        });
    });

    // Category Toggle buttons
    const toggleCatBtns = categoriesContainer.querySelectorAll('.cat-header-toggle');
    toggleCatBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            // Prevent toggle if skip button clicked
            if (e.target.closest('.skip-cat-btn')) return;
            
            const catContainer = e.target.closest('.cat-container');
            const body = catContainer.querySelector('.cat-body');
            const iconSpan = catContainer.querySelector('.toggle-cat-btn');
            
            if (body && iconSpan) {
                body.classList.toggle('hidden');
                iconSpan.classList.toggle('rotate-180');
            }
        });
    });

    // Info tooltips
    const infoIcons = categoriesContainer.querySelectorAll('.info-tip-icon');
    infoIcons.forEach(icon => {
        icon.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = e.currentTarget.dataset.id;
            setActiveTip(activeTip === id ? null : id);
        });
    });
}

// --- CSV Export ---
// Escapes CSV cells by wrapping them in quotes and doubling internal quotes
function csvEscape(value) {
    const str = (value ?? '').toString();
    return '"' + str.replace(/"/g, '""') + '"';
}

// Builds the CSV that both the download button and the visualization hand-off use.
// Columns must stay in sync with the parser in visualization.html.
function buildCSV() {
    const head = ['Category', 'Subcategory', 'Question', 'Weight', 'Answer'].map(csvEscape).join(',') + '\n';
    let rows = [];

    questions.forEach(q => {
        const weight = q.weight ?? 1;
        if (skippedCats.has(q.category)) {
            rows.push([q.category, q.subcategory, q.question, weight, 'Skipped'].map(csvEscape).join(','));
        } else if (visibleQuestions.has(q.id)) {
            rows.push([q.category, q.subcategory, q.question, weight, answers[q.id] ?? ''].map(csvEscape).join(','));
        }
    });

    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');
    const timestamp = `${year}${month}${day}_${hours}${minutes}${seconds}`;
    const randomSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();

    return {
        csv: head + rows.join('\n'),
        filename: `results_${timestamp}_${randomSuffix}.csv`
    };
}

function exportCSV() {
    const { csv, filename } = buildCSV();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

// Hands the current answers to visualization.html so it can render them on arrival
// without the user having to download-then-upload their own file.
function stashResultsForVisualization() {
    if (Object.keys(answers).length === 0 && skippedCats.size === 0) {
        // Nothing answered yet — leave any previous hand-off untouched.
        return;
    }
    try {
        localStorage.setItem('compassResults', JSON.stringify(buildCSV()));
    } catch (e) {
        console.error('Failed to stash results for visualization:', e);
    }
}

function saveState() {
    localStorage.setItem('compassState', JSON.stringify({
        answers,
        skippedCats: Array.from(skippedCats),
        showSub
    }));
}

function resetAll() {
    if (confirm("Are you sure you want to reset all answers?")) {
        answers = {};
        skippedCats = new Set();
        localStorage.removeItem('compassState');
        localStorage.removeItem('compassResults');
        updateVisibleQuestions();
        render();
    }
}

// Start Application
document.addEventListener('DOMContentLoaded', init);
