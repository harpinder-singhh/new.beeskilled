(function () {
    'use strict';


    const REVIEWS_API_URL = 'https://script.google.com/macros/s/AKfycby3ntBIFyFeHhYsYMMCbXMZLdNWirOn0EMngjdjTVXl36eiAP1Gywmb8JM2edZ6y-KP/exec';

    const MIN_FORM_OPEN_MS = 3000;
    const DUPLICATE_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 hours
    const STORAGE_KEY = 'beeskilled_submitted_reviews_v1';

    const RATING_LABELS = {
        1: '1 / 5 — Poor',
        2: '2 / 5 — Fair',
        3: '3 / 5 — Good',
        4: '4 / 5 — Very Good',
        5: '5 / 5 — Excellent'
    };

    const AVATAR_PALETTE = [
        '#17130d',
        '#b97600',
        '#3a3327',
        '#8a6b1f',
        '#5c4928',
        '#2e2618'
    ];

    let approvedReviews = [];
    let selectedRating = 0;
    let modalOpenedAt = 0;
    let isSubmitting = false;
    let scrollRafId = null;
    let resizeRafId = null;
    let targetSlideIndex = null;
    let targetUnlockTimer = null;

    // DOM references
    const ratingPill = document.getElementById('reviewsRatingPill');
    const avgScoreEl = document.getElementById('reviewsAvgScore');
    const avgStarsEl = document.getElementById('reviewsAvgStars');
    const countLabelEl = document.getElementById('reviewsCountLabel');

    const breakdownCard = document.getElementById('reviewsBreakdownCard');
    const breakdownAvgScore = document.getElementById('breakdownAvgScore');
    const breakdownAvgStars = document.getElementById('breakdownAvgStars');
    const breakdownCountText = document.getElementById('breakdownCountText');
    const distributionBarsEl = document.getElementById('reviewsDistributionBars');

    const loadingState = document.getElementById('reviewsLoadingState');
    const errorState = document.getElementById('reviewsErrorState');
    const errorMessageEl = document.getElementById('reviewsErrorMessage');
    const emptyState = document.getElementById('reviewsEmptyState');
    const reviewsGrid = document.getElementById('reviewsGrid');
    const loadMoreWrap = document.getElementById('reviewsLoadMoreWrap');
    const retryBtn = document.getElementById('retryLoadReviewsBtn');

    const openModalBtn = document.getElementById('openReviewModalBtn');
    const emptyWriteBtn = document.getElementById('emptyWriteReviewBtn');
    const reviewModal = document.getElementById('reviewModal');
    const closeModalBtn = document.getElementById('closeReviewModal');
    const doneModalBtn = document.getElementById('doneReviewModalBtn');

    const reviewForm = document.getElementById('studentReviewForm');
    const formSuccessPanel = document.getElementById('reviewFormSuccess');
    const submittedIdEl = document.getElementById('reviewSubmittedId');
    const formErrorEl = document.getElementById('reviewFormError');

    const nameInput = document.getElementById('revName');
    const collegeInput = document.getElementById('revCollege');
    const domainSelect = document.getElementById('revDomain');
    const domainOtherWrap = document.getElementById('revDomainOtherWrap');
    const domainOtherInput = document.getElementById('revDomainOther');
    const ratingHiddenInput = document.getElementById('revRating');
    const starPicker = document.getElementById('starPicker');
    const starButtons = starPicker ? Array.from(starPicker.querySelectorAll('.star-btn')) : [];
    const starPickerText = document.getElementById('starPickerText');
    const reviewTextarea = document.getElementById('revText');
    const charCountEl = document.getElementById('revCharCount');
    const consentCheckbox = document.getElementById('revConsent');
    const honeypotInput = document.getElementById('revWebsite');
    const submitBtn = document.getElementById('reviewSubmitBtn');

    if (!reviewModal || !reviewsGrid) return;

    // Move modal directly under <body> so z-index sits cleanly above fixed header
    document.body.appendChild(reviewModal);

    // Create Carousel Controls right after #reviewsGrid (no index.html changes needed)
    const carouselControls = document.createElement('div');
    carouselControls.className = 'reviews-carousel-controls';
    carouselControls.hidden = true;
    carouselControls.innerHTML = `
        <button type="button" class="reviews-nav-btn" id="reviewsPrevBtn" aria-label="Previous review">
            <i class="fas fa-chevron-left"></i>
        </button>
        <div class="reviews-slider-center">
            <div class="reviews-dots" id="reviewsDots" role="tablist" aria-label="Review slides"></div>
            <span class="reviews-counter" id="reviewsCounter" hidden>1 / 1</span>
        </div>
        <button type="button" class="reviews-nav-btn" id="reviewsNextBtn" aria-label="Next review">
            <i class="fas fa-chevron-right"></i>
        </button>
    `;
    reviewsGrid.insertAdjacentElement('afterend', carouselControls);

    const prevBtn = document.getElementById('reviewsPrevBtn');
    const nextBtn = document.getElementById('reviewsNextBtn');
    const dotsEl = document.getElementById('reviewsDots');
    const counterEl = document.getElementById('reviewsCounter');

    /* ─── UTILITIES ─────────────────────────────────────────── */

    function isApiConfigured() {
        return (
            typeof REVIEWS_API_URL === 'string' &&
            REVIEWS_API_URL.startsWith('https://script.google.com/macros/s/') &&
            !REVIEWS_API_URL.includes('PASTE_YOUR_')
        );
    }

    function normalizeKey(str) {
        return String(str || '')
            .trim()
            .toLowerCase()
            .replace(/\s+/g, ' ');
    }

    function getInitials(name) {
        const parts = String(name || '')
            .trim()
            .split(/\s+/)
            .filter(Boolean);
        if (parts.length === 0) return 'ST';
        if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }

    function getAvatarColor(name) {
        let hash = 0;
        const s = String(name || '');
        for (let i = 0; i < s.length; i++) {
            hash = (hash * 31 + s.charCodeAt(i)) | 0;
        }
        return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
    }

    function formatDisplayDate(rawDate) {
        if (!rawDate) return '';
        const d = new Date(rawDate);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleDateString('en-IN', {
            month: 'short',
            year: 'numeric'
        });
    }

    function renderStarIcons(container, ratingValue, allowHalf) {
        container.textContent = '';
        const value = Math.max(0, Math.min(5, Number(ratingValue) || 0));

        for (let i = 1; i <= 5; i++) {
            const icon = document.createElement('i');
            if (value >= i) {
                icon.className = 'fas fa-star';
            } else if (allowHalf && value >= i - 0.5) {
                icon.className = 'fas fa-star-half-alt';
            } else {
                icon.className = 'far fa-star star-empty';
            }
            icon.setAttribute('aria-hidden', 'true');
            container.appendChild(icon);
        }
    }

    /* ─── DUPLICATE PROTECTION (CLIENT-SIDE) ────────────────── */

    function getRecentSubmissions() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            const parsed = raw ? JSON.parse(raw) : [];
            const now = Date.now();
            return Array.isArray(parsed)
                ? parsed.filter((item) => item && now - item.ts < DUPLICATE_COOLDOWN_MS)
                : [];
        } catch (_) {
            return [];
        }
    }

    function isClientDuplicate(name, college, domain) {
        const fingerprint = `${normalizeKey(name)}|${normalizeKey(college)}|${normalizeKey(domain)}`;
        return getRecentSubmissions().some((item) => item.fp === fingerprint);
    }

    function recordClientSubmission(name, college, domain) {
        try {
            const list = getRecentSubmissions();
            const fingerprint = `${normalizeKey(name)}|${normalizeKey(college)}|${normalizeKey(domain)}`;
            list.push({ fp: fingerprint, ts: Date.now() });
            localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
        } catch (_) {
            // Ignore storage restrictions
        }
    }

    /* ─── STATS CALCULATION & RENDERING ─────────────────────── */

    function calculateStats(reviews) {
        const distribution = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
        let sum = 0;

        reviews.forEach((rev) => {
            const r = Math.round(Number(rev.rating));
            if (r >= 1 && r <= 5) {
                distribution[r] += 1;
                sum += r;
            }
        });

        const total = reviews.length;
        const average = total > 0 ? sum / total : 0;

        return { total, average, distribution };
    }

    function renderStats(stats) {
        if (stats.total === 0) {
            ratingPill.hidden = true;
            breakdownCard.hidden = true;
            return;
        }

        const avgFormatted = stats.average.toFixed(1);
        const countLabel = stats.total === 1
            ? '1 approved review'
            : `${stats.total} approved reviews`;

        // Header summary pill (desktop)
        avgScoreEl.textContent = avgFormatted;
        renderStarIcons(avgStarsEl, stats.average, true);
        avgStarsEl.setAttribute('aria-label', `${avgFormatted} out of 5 stars`);
        countLabelEl.textContent = countLabel;
        ratingPill.hidden = false;

        // Distribution breakdown card
        breakdownAvgScore.textContent = avgFormatted;
        renderStarIcons(breakdownAvgStars, stats.average, true);
        breakdownCountText.textContent = countLabel;

        distributionBarsEl.textContent = '';
        for (let star = 5; star >= 1; star--) {
            const count = stats.distribution[star] || 0;
            const pct = stats.total > 0 ? Math.round((count / stats.total) * 100) : 0;

            const row = document.createElement('div');
            row.className = 'dist-row';

            const label = document.createElement('span');
            label.className = 'dist-label';
            label.textContent = `${star} `;
            const starIcon = document.createElement('i');
            starIcon.className = 'fas fa-star';
            starIcon.setAttribute('aria-hidden', 'true');
            label.appendChild(starIcon);

            const track = document.createElement('div');
            track.className = 'dist-track';
            const fill = document.createElement('div');
            fill.className = 'dist-fill';
            fill.style.width = `${pct}%`;
            track.appendChild(fill);

            const meta = document.createElement('span');
            meta.className = 'dist-meta';
            meta.textContent = `${count} (${pct}%)`;

            row.appendChild(label);
            row.appendChild(track);
            row.appendChild(meta);
            distributionBarsEl.appendChild(row);
        }

        breakdownCard.hidden = false;
    }

    /* ─── SMART READ MORE DETECTION ─────────────────────────── */

    function setReadMoreButtonState(toggleBtn, expanded) {
        const label = toggleBtn.querySelector('.read-more-label');
        if (label) {
            label.textContent = expanded ? 'Show less' : 'Read more';
        }
        toggleBtn.setAttribute('aria-expanded', String(expanded));
    }

    function syncReadMoreButtons() {
        const cards = reviewsGrid.querySelectorAll('.review-card');
        cards.forEach((card) => {
            const textEl = card.querySelector('.review-text');
            const toggleBtn = card.querySelector('.review-read-more');
            if (!textEl || !toggleBtn) return;

            const isExpanded = card.dataset.expanded === 'true';

            // Temporarily clamp to measure exact overflow for current width
            textEl.classList.add('is-clamped');
            const needsClamp = textEl.scrollHeight > textEl.clientHeight + 2;

            if (!needsClamp) {
                textEl.classList.remove('is-clamped');
                toggleBtn.hidden = true;
                card.dataset.expanded = 'false';
                setReadMoreButtonState(toggleBtn, false);
                return;
            }

            toggleBtn.hidden = false;
            if (isExpanded) {
                textEl.classList.remove('is-clamped');
                setReadMoreButtonState(toggleBtn, true);
            } else {
                textEl.classList.add('is-clamped');
                setReadMoreButtonState(toggleBtn, false);
            }
        });
    }

    /* ─── BULLETPROOF CAROUSEL NAVIGATION ───────────────────── */

    function getStopPositions() {
        const cards = Array.from(reviewsGrid.querySelectorAll('.review-card'));
        const maxScroll = Math.max(0, Math.round(reviewsGrid.scrollWidth - reviewsGrid.clientWidth));

        if (cards.length === 0 || maxScroll <= 4) {
            return { cards, maxScroll: 0, stops: [0] };
        }

        const style = window.getComputedStyle(reviewsGrid);
        const padLeft = parseFloat(style.paddingLeft) || 0;
        const stops = [];

        cards.forEach((card) => {
            // #reviews .reviews-grid has position: relative -> exact offsetLeft
            const rawLeft = Math.round(card.offsetLeft - padLeft);
            const clamped = Math.min(maxScroll, Math.max(0, rawLeft));

            // Deduplicate stops that collapse into maxScroll
            if (stops.length === 0 || clamped - stops[stops.length - 1] > 8) {
                stops.push(clamped);
            }
        });

        // Make sure the final edge is reachable if slightly shy of maxScroll
        if (stops.length > 0 && maxScroll - stops[stops.length - 1] > 8) {
            stops.push(maxScroll);
        }

        return { cards, maxScroll, stops };
    }

    function getCarouselMetrics() {
        const { cards, maxScroll, stops } = getStopPositions();
        const scrollLeft = reviewsGrid.scrollLeft;

        let currentIndex = 0;
        let minDiff = Infinity;

        stops.forEach((pos, idx) => {
            const diff = Math.abs(scrollLeft - pos);
            if (diff < minDiff) {
                minDiff = diff;
                currentIndex = idx;
            }
        });

        return {
            cards,
            maxScroll,
            stops,
            stopCount: stops.length,
            currentIndex
        };
    }

    function buildCarouselDots(stopCount, activeIndex) {
        dotsEl.textContent = '';

        if (stopCount > 10) {
            dotsEl.hidden = true;
            counterEl.hidden = false;
            counterEl.textContent = `${activeIndex + 1} / ${stopCount}`;
            return;
        }

        dotsEl.hidden = false;
        counterEl.hidden = true;

        const frag = document.createDocumentFragment();
        for (let i = 0; i < stopCount; i++) {
            const dot = document.createElement('button');
            dot.type = 'button';
            dot.className = 'reviews-dot' + (i === activeIndex ? ' is-active' : '');
            dot.setAttribute('aria-label', `Go to slide ${i + 1}`);
            dot.setAttribute('aria-selected', String(i === activeIndex));
            dot.dataset.index = String(i);
            frag.appendChild(dot);
        }
        dotsEl.appendChild(frag);
    }

    function syncControlIndicators(activeIndex, stopCount) {
        prevBtn.disabled = activeIndex <= 0;
        nextBtn.disabled = activeIndex >= stopCount - 1;

        if (stopCount > 10) {
            dotsEl.hidden = true;
            counterEl.hidden = false;
            counterEl.textContent = `${activeIndex + 1} / ${stopCount}`;
        } else {
            Array.from(dotsEl.children).forEach((dot, idx) => {
                const active = idx === activeIndex;
                dot.classList.toggle('is-active', active);
                dot.setAttribute('aria-selected', String(active));
            });
        }
    }

    function updateCarouselState(rebuildDots) {
        if (approvedReviews.length <= 1 || reviewsGrid.hidden) {
            carouselControls.hidden = true;
            return;
        }

        const { maxScroll, stopCount, currentIndex } = getCarouselMetrics();

        if (maxScroll <= 4 || stopCount <= 1) {
            carouselControls.hidden = true;
            return;
        }

        carouselControls.hidden = false;
        const displayIndex = targetSlideIndex !== null
            ? Math.min(stopCount - 1, Math.max(0, targetSlideIndex))
            : currentIndex;

        if (rebuildDots || (dotsEl.children.length !== stopCount && stopCount <= 10)) {
            buildCarouselDots(stopCount, displayIndex);
        }

        syncControlIndicators(displayIndex, stopCount);
    }

    function unlockTargetSlide() {
        clearTimeout(targetUnlockTimer);
        targetUnlockTimer = null;
        targetSlideIndex = null;
    }

    function scrollToSlide(index) {
        const { stops, stopCount } = getCarouselMetrics();
        if (stopCount <= 1) return;

        const clampedIdx = Math.min(stopCount - 1, Math.max(0, index));
        targetSlideIndex = clampedIdx;

        clearTimeout(targetUnlockTimer);
        targetUnlockTimer = setTimeout(() => {
            targetSlideIndex = null;
            updateCarouselState(false);
        }, 550);

        reviewsGrid.scrollTo({
            left: stops[clampedIdx],
            behavior: 'smooth'
        });

        syncControlIndicators(clampedIdx, stopCount);
    }

    function scrollCarouselBy(direction) {
        const { currentIndex } = getCarouselMetrics();
        const baseIndex = targetSlideIndex !== null ? targetSlideIndex : currentIndex;
        scrollToSlide(baseIndex + direction);
    }

    function createReviewCard(review) {
        const card = document.createElement('article');
        card.className = 'review-card';
        card.dataset.expanded = 'false';

        // Top row: Stars + Domain badge
        const topRow = document.createElement('div');
        topRow.className = 'review-card-top';

        const starsEl = document.createElement('div');
        starsEl.className = 'review-stars';
        const ratingNum = Math.max(1, Math.min(5, Math.round(Number(review.rating) || 0)));
        starsEl.setAttribute('aria-label', `${ratingNum} out of 5 stars`);
        renderStarIcons(starsEl, ratingNum, false);

        const domainBadge = document.createElement('span');
        domainBadge.className = 'review-domain-badge';
        domainBadge.textContent = review.domain || 'Internship';
        domainBadge.title = review.domain || 'Internship';

        topRow.appendChild(starsEl);
        topRow.appendChild(domainBadge);

        // Comment body + Read more toggle
        const bodyEl = document.createElement('div');
        bodyEl.className = 'review-body';

        const textEl = document.createElement('p');
        textEl.className = 'review-text';
        textEl.textContent = review.review || '';

        const readMoreBtn = document.createElement('button');
        readMoreBtn.type = 'button';
        readMoreBtn.className = 'review-read-more';
        readMoreBtn.setAttribute('aria-expanded', 'false');
        readMoreBtn.hidden = true;

        const readMoreLabel = document.createElement('span');
        readMoreLabel.className = 'read-more-label';
        readMoreLabel.textContent = 'Read more';

        const readMoreIcon = document.createElement('i');
        readMoreIcon.className = 'fas fa-chevron-down';
        readMoreIcon.setAttribute('aria-hidden', 'true');

        readMoreBtn.appendChild(readMoreLabel);
        readMoreBtn.appendChild(readMoreIcon);

        readMoreBtn.addEventListener('click', () => {
            const wasExpanded = card.dataset.expanded === 'true';
            const nextExpanded = !wasExpanded;
            card.dataset.expanded = String(nextExpanded);
            textEl.classList.toggle('is-clamped', !nextExpanded);
            setReadMoreButtonState(readMoreBtn, nextExpanded);
        });

        bodyEl.appendChild(textEl);
        bodyEl.appendChild(readMoreBtn);

        // Author footer
        const authorEl = document.createElement('div');
        authorEl.className = 'review-author';

        const avatarEl = document.createElement('div');
        avatarEl.className = 'review-avatar';
        avatarEl.style.background = getAvatarColor(review.name);
        avatarEl.textContent = getInitials(review.name);
        avatarEl.setAttribute('aria-hidden', 'true');

        const metaEl = document.createElement('div');
        metaEl.className = 'review-author-meta';

        const nameEl = document.createElement('div');
        nameEl.className = 'review-name';
        nameEl.textContent = review.name || 'Student';
        nameEl.title = review.name || 'Student';

        const collegeEl = document.createElement('div');
        collegeEl.className = 'review-role';
        collegeEl.textContent = review.college || '';
        collegeEl.title = review.college || '';

        metaEl.appendChild(nameEl);
        metaEl.appendChild(collegeEl);

        const formattedDate = formatDisplayDate(review.date);
        if (formattedDate) {
            const dateEl = document.createElement('div');
            dateEl.className = 'review-date';
            dateEl.textContent = formattedDate;
            metaEl.appendChild(dateEl);
        }

        authorEl.appendChild(avatarEl);
        authorEl.appendChild(metaEl);

        card.appendChild(topRow);
        card.appendChild(bodyEl);
        card.appendChild(authorEl);

        return card;
    }

    function renderReviewsSlider() {
        unlockTargetSlide();
        reviewsGrid.textContent = '';
        if (loadMoreWrap) loadMoreWrap.hidden = true;

        if (approvedReviews.length === 0) {
            reviewsGrid.hidden = true;
            carouselControls.hidden = true;
            emptyState.hidden = false;
            return;
        }

        emptyState.hidden = true;
        reviewsGrid.classList.toggle('single-review', approvedReviews.length === 1);

        const fragment = document.createDocumentFragment();
        approvedReviews.forEach((rev) => fragment.appendChild(createReviewCard(rev)));
        reviewsGrid.appendChild(fragment);
        reviewsGrid.hidden = false;
        reviewsGrid.scrollLeft = 0;

        requestAnimationFrame(() => {
            syncReadMoreButtons();
            updateCarouselState(true);
        });
    }

    /* ─── FETCH APPROVED REVIEWS ────────────────────────────── */

    async function loadApprovedReviews() {
        loadingState.hidden = false;
        errorState.hidden = true;
        emptyState.hidden = true;
        reviewsGrid.hidden = true;
        carouselControls.hidden = true;
        if (loadMoreWrap) loadMoreWrap.hidden = true;

        if (!isApiConfigured()) {
            loadingState.hidden = true;
            ratingPill.hidden = true;
            breakdownCard.hidden = true;
            emptyState.hidden = false;
            console.warn('[BeeSkilled Reviews] Set REVIEWS_API_URL in reviews.js to your deployed Google Apps Script Web App URL.');
            return;
        }

        try {
            const response = await fetch(`${REVIEWS_API_URL}?action=getApprovedReviews`, {
                method: 'GET',
                cache: 'no-store'
            });

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            const data = await response.json();
            if (!data || data.ok !== true || !Array.isArray(data.reviews)) {
                throw new Error(data && data.error ? data.error : 'Invalid response from review server.');
            }

            approvedReviews = data.reviews.filter((item) => {
                const r = Number(item && item.rating);
                return (
                    item &&
                    typeof item.name === 'string' &&
                    item.name.trim().length > 0 &&
                    typeof item.review === 'string' &&
                    item.review.trim().length > 0 &&
                    r >= 1 &&
                    r <= 5
                );
            });

            loadingState.hidden = true;

            const stats = calculateStats(approvedReviews);
            renderStats(stats);
            renderReviewsSlider();
        } catch (err) {
            console.error('[BeeSkilled Reviews] Fetch error:', err);
            loadingState.hidden = true;
            ratingPill.hidden = true;
            breakdownCard.hidden = true;
            errorMessageEl.textContent = 'We could not load student reviews at the moment. Please try again shortly.';
            errorState.hidden = false;
        }
    }

    /* ─── MODAL & STAR PICKER CONTROLS ──────────────────────── */

    function updateStarVisuals(hoverValue) {
        const activeVal = hoverValue || selectedRating;
        starButtons.forEach((btn) => {
            const val = Number(btn.dataset.value);
            btn.classList.toggle('is-hovered', Boolean(hoverValue && val <= hoverValue));
            btn.classList.toggle('is-selected', Boolean(!hoverValue && val <= selectedRating));
            btn.setAttribute('aria-checked', String(val === selectedRating));
        });
        starPickerText.textContent = activeVal ? RATING_LABELS[activeVal] : 'Select a rating (1–5)';
    }

    function setRating(val) {
        selectedRating = val;
        ratingHiddenInput.value = String(val);
        updateStarVisuals(0);
    }

    function showFormError(msg) {
        formErrorEl.textContent = msg;
        formErrorEl.hidden = false;
    }

    function clearFormError() {
        formErrorEl.textContent = '';
        formErrorEl.hidden = true;
    }

    function setSubmitLoading(loading) {
        isSubmitting = loading;
        submitBtn.disabled = loading;
        const label = submitBtn.querySelector('.review-btn-label');
        const loader = submitBtn.querySelector('.review-btn-loader');
        if (label) label.hidden = loading;
        if (loader) loader.hidden = !loading;
    }

    function resetReviewForm() {
        reviewForm.reset();
        selectedRating = 0;
        ratingHiddenInput.value = '';
        domainOtherWrap.hidden = true;
        domainOtherInput.required = false;
        charCountEl.textContent = '0 / 600';
        updateStarVisuals(0);
        clearFormError();
        setSubmitLoading(false);
        reviewForm.hidden = false;
        formSuccessPanel.hidden = true;
        submittedIdEl.hidden = true;
    }

    function openReviewModal() {
        resetReviewForm();
        modalOpenedAt = Date.now();
        reviewModal.classList.add('open');
        reviewModal.setAttribute('aria-hidden', 'false');
        document.body.style.overflow = 'hidden';
        setTimeout(() => nameInput && nameInput.focus(), 120);
    }

    function closeReviewModal() {
        if (isSubmitting) return;
        reviewModal.classList.remove('open');
        reviewModal.setAttribute('aria-hidden', 'true');
        document.body.style.overflow = '';
    }

    /* ─── FORM SUBMISSION ───────────────────────────────────── */

    async function handleReviewSubmit(e) {
        e.preventDefault();
        clearFormError();

        if (isSubmitting) return;

        if (!isApiConfigured()) {
            showFormError('Review submission is not connected yet. Please configure the Google Apps Script Web App URL in reviews.js.');
            return;
        }

        if (honeypotInput && honeypotInput.value.trim() !== '') {
            showFormError('Submission rejected.');
            return;
        }

        if (Date.now() - modalOpenedAt < MIN_FORM_OPEN_MS) {
            showFormError('Please take a moment to review your details before submitting.');
            return;
        }

        const studentName = nameInput.value.trim();
        const collegeName = collegeInput.value.trim();
        const selectedDomain = domainSelect.value.trim();
        const internshipDomain = selectedDomain === 'Other'
            ? domainOtherInput.value.trim()
            : selectedDomain;
        const starRating = Number(ratingHiddenInput.value);
        const reviewText = reviewTextarea.value.trim();
        const consent = consentCheckbox.checked;

        if (studentName.length < 2 || studentName.length > 80) {
            showFormError('Please enter your full name (2–80 characters).');
            nameInput.focus();
            return;
        }

        if (collegeName.length < 2 || collegeName.length > 120) {
            showFormError('Please enter your college name (2–120 characters).');
            collegeInput.focus();
            return;
        }

        if (!internshipDomain || internshipDomain.length < 2 || internshipDomain.length > 80) {
            showFormError('Please select or enter your internship domain.');
            (selectedDomain === 'Other' ? domainOtherInput : domainSelect).focus();
            return;
        }

        if (!Number.isInteger(starRating) || starRating < 1 || starRating > 5) {
            showFormError('Please select a star rating between 1 and 5.');
            starButtons[0] && starButtons[0].focus();
            return;
        }

        if (reviewText.length < 20 || reviewText.length > 600) {
            showFormError('Please write a review between 20 and 600 characters.');
            reviewTextarea.focus();
            return;
        }

        if (!consent) {
            showFormError('Please confirm permission for BeeSkilled to display your review on its website.');
            consentCheckbox.focus();
            return;
        }

        if (isClientDuplicate(studentName, collegeName, internshipDomain)) {
            showFormError('You have already submitted a review for this internship domain recently.');
            return;
        }

        const payload = {
            studentName,
            collegeName,
            internshipDomain,
            starRating,
            reviewText,
            consent: true,
            website: honeypotInput ? honeypotInput.value : ''
        };

        setSubmitLoading(true);

        try {
            const response = await fetch(REVIEWS_API_URL, {
                method: 'POST',
                headers: {
                    'Content-Type': 'text/plain;charset=utf-8'
                },
                body: JSON.stringify(payload)
            });

            if (!response.ok) {
                throw new Error(`Server returned status ${response.status}`);
            }

            const result = await response.json();
            if (!result || result.ok !== true) {
                throw new Error(result && result.error ? result.error : 'Could not save your review.');
            }

            recordClientSubmission(studentName, collegeName, internshipDomain);

            reviewForm.hidden = true;
            if (result.reviewId) {
                submittedIdEl.textContent = `Reference ID: ${result.reviewId}`;
                submittedIdEl.hidden = false;
            }
            formSuccessPanel.hidden = false;
        } catch (err) {
            console.error('[BeeSkilled Reviews] Submit error:', err);
            showFormError(err.message || 'Submission failed. Please check your connection and try again.');
        } finally {
            setSubmitLoading(false);
        }
    }

    /* ─── EVENT BINDINGS ────────────────────────────────────── */

    prevBtn?.addEventListener('click', () => scrollCarouselBy(-1));
    nextBtn?.addEventListener('click', () => scrollCarouselBy(1));

    dotsEl?.addEventListener('click', (e) => {
        const dot = e.target.closest('.reviews-dot');
        if (!dot) return;
        const idx = Number(dot.dataset.index);
        if (Number.isNaN(idx)) return;
        scrollToSlide(idx);
    });

    // Manual touch / wheel interaction immediately unlocks programmatic target
    reviewsGrid.addEventListener('touchstart', unlockTargetSlide, { passive: true });
    reviewsGrid.addEventListener('wheel', unlockTargetSlide, { passive: true });

    reviewsGrid.addEventListener('scroll', () => {
        if (scrollRafId) return;
        scrollRafId = requestAnimationFrame(() => {
            scrollRafId = null;
            if (targetSlideIndex !== null) {
                const { stops } = getCarouselMetrics();
                const targetPos = stops[targetSlideIndex];
                if (targetPos !== undefined && Math.abs(reviewsGrid.scrollLeft - targetPos) <= 4) {
                    unlockTargetSlide();
                }
            }
            updateCarouselState(false);
        });
    }, { passive: true });

    reviewsGrid.addEventListener('scrollend', () => {
        unlockTargetSlide();
        updateCarouselState(false);
    });

    window.addEventListener('resize', () => {
        if (resizeRafId) return;
        resizeRafId = requestAnimationFrame(() => {
            resizeRafId = null;
            unlockTargetSlide();
            syncReadMoreButtons();
            updateCarouselState(true);
        });
    }, { passive: true });

    openModalBtn?.addEventListener('click', openReviewModal);
    emptyWriteBtn?.addEventListener('click', openReviewModal);
    closeModalBtn?.addEventListener('click', closeReviewModal);
    doneModalBtn?.addEventListener('click', closeReviewModal);

    reviewModal.addEventListener('click', (e) => {
        if (e.target === reviewModal) closeReviewModal();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && reviewModal.classList.contains('open')) {
            closeReviewModal();
        }
    });

    domainSelect?.addEventListener('change', () => {
        const isOther = domainSelect.value === 'Other';
        domainOtherWrap.hidden = !isOther;
        domainOtherInput.required = isOther;
        if (!isOther) domainOtherInput.value = '';
    });

    starButtons.forEach((btn) => {
        const val = Number(btn.dataset.value);
        btn.addEventListener('mouseenter', () => updateStarVisuals(val));
        btn.addEventListener('mouseleave', () => updateStarVisuals(0));
        btn.addEventListener('click', () => setRating(val));
        btn.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                e.preventDefault();
                const next = Math.min(5, (selectedRating || 0) + 1);
                setRating(next);
                starButtons[next - 1].focus();
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault();
                const prev = Math.max(1, (selectedRating || 2) - 1);
                setRating(prev);
                starButtons[prev - 1].focus();
            }
        });
    });

    reviewTextarea?.addEventListener('input', () => {
        charCountEl.textContent = `${reviewTextarea.value.length} / 600`;
    });

    reviewForm?.addEventListener('submit', handleReviewSubmit);
    retryBtn?.addEventListener('click', loadApprovedReviews);

    // Initial load
    loadApprovedReviews();
})();
