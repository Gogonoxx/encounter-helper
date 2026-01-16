/**
 * Encounter Helper
 * Adds encounter building functionality to the PF2E Compendium Browser.
 * - Button in Combat Tracker opens Bestiary with Encounter Panel
 * - Role badges on creature entries
 * - XP calculation (PwL + Standard)
 * - Add creatures to encounter list
 */

const MODULE_ID = 'encounter-helper';

// ============================================================================
// Configuration
// ============================================================================

// Exact source names (slugified keys in V13)
const ALLOWED_SOURCES = [
  'pathfinder-bestiary',
  'pathfinder-bestiary-2',
  'pathfinder-bestiary-3',
  'pathfinder-monster-core'
];

// Display names for matching (as backup)
const ALLOWED_SOURCE_LABELS = [
  'Pathfinder Bestiary',
  'Pathfinder Bestiary 2',
  'Pathfinder Bestiary 3',
  'Pathfinder Monster Core'
];

// Full role names for badges (no abbreviations per user request)
const ROLE_DISPLAY = {
  'Artillery': 'Artillery',
  'Brute': 'Brute',
  'Skirmisher': 'Skirmisher',
  'Lurker': 'Lurker',
  'Soldier': 'Soldier',
  'Controller': 'Controller',
  'Leader': 'Leader',
  'Non-Combat': 'Non-Combat'
};

// Role traits for auto-injection (lowercase for trait system)
const ROLE_TRAITS = ['artillery', 'brute', 'skirmisher', 'lurker', 'soldier', 'controller', 'leader'];

// Role tooltips - tactical hints for GMs
const ROLE_TOOLTIPS = {
  artillery: 'Ranged Damage Dealer. Stay back, target squishies, retreat if engaged.',
  brute: 'Melee Damage Dealer. Charge in, smash faces, take the hits.',
  skirmisher: 'Versatile Striker. Hit and run, flank constantly, never stay put.',
  lurker: 'Alpha Strike Dealer. Hide, wait, one devastating hit, reposition.',
  soldier: 'Melee Controller. AoO, Grapple, Trip - lock down the battlefield.',
  controller: 'Ranged Controller. AoE, debuffs, terrain - limit their options.',
  leader: 'Force Multiplier. Buff, heal, coordinate - the squad is stronger together.'
};

// PwL XP Table (extended range -7 to +7)
const PWL_XP = {
  '-7': 9, '-6': 12, '-5': 14, '-4': 18, '-3': 21, '-2': 26, '-1': 32,
  '0': 40,
  '1': 48, '2': 60, '3': 72, '4': 90, '5': 108, '6': 135, '7': 160
};

// Standard PF2E XP Table (-4 to +4)
const STANDARD_XP = {
  '-4': 10, '-3': 15, '-2': 20, '-1': 30,
  '0': 40,
  '1': 60, '2': 80, '3': 120, '4': 160
};

// ============================================================================
// State
// ============================================================================

let roleData = null;
let encounterMode = false; // Only show panel when opened via button
let selectedCreatures = [];
let usePwL = true;
let partyLevel = 5;
let partySize = 4;
let activeRoleFilters = new Set(); // Active role filters
let showRoleIndicators = false; // Toggle for Actor Directory role indicators

// ============================================================================
// Role Data Loading
// ============================================================================

async function loadRoleData() {
  if (roleData) return roleData;

  try {
    const response = await fetch(`modules/${MODULE_ID}/data/role-lookup.json`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    roleData = await response.json();
    console.log(`${MODULE_ID} | Loaded ${Object.keys(roleData).length} creature roles`);
    return roleData;
  } catch (err) {
    console.error(`${MODULE_ID} | Failed to load role data:`, err);
    roleData = {};
    return roleData;
  }
}

// ============================================================================
// XP Calculation
// ============================================================================

function calculateXP(creatureLevel, partyLvl, pwl = true) {
  const diff = creatureLevel - partyLvl;
  const table = pwl ? PWL_XP : STANDARD_XP;

  // Clamp to table bounds
  const minDiff = pwl ? -7 : -4;
  const maxDiff = pwl ? 7 : 4;
  const clampedDiff = Math.max(minDiff, Math.min(maxDiff, diff));

  return table[String(clampedDiff)] || 0;
}

function getTotalXP() {
  return selectedCreatures.reduce((sum, c) => sum + calculateXP(c.level, partyLevel, usePwL), 0);
}

function getDifficulty(totalXP, size, pwl) {
  const thresholds = pwl
    ? { trivial: 50, low: 70, moderate: 100, severe: 130, extreme: 170 }
    : { trivial: 40, low: 60, moderate: 80, severe: 120, extreme: 160 };

  const adjustment = (size - 4) * 20;

  if (totalXP >= thresholds.extreme + adjustment) return 'extreme';
  if (totalXP >= thresholds.severe + adjustment) return 'severe';
  if (totalXP >= thresholds.moderate + adjustment) return 'moderate';
  if (totalXP >= thresholds.low + adjustment) return 'low';
  return 'trivial';
}

// ============================================================================
// Open Compendium Browser in Encounter Mode (V13 API)
// ============================================================================

async function openEncounterBuilder() {
  const browser = game.pf2e?.compendiumBrowser;
  if (!browser) {
    ui.notifications.warn('PF2E Compendium Browser not available');
    return;
  }

  // Set encounter mode flag BEFORE opening
  encounterMode = true;
  console.log(`${MODULE_ID} | Opening encounter builder, encounterMode set to true`);

  try {
    // V13 API: openTab initializes the tab and opens the browser
    await browser.openTab('bestiary');
    console.log(`${MODULE_ID} | Bestiary tab opened via V13 API`);

    // Wait for render to complete, then set up our UI
    setTimeout(() => {
      const root = browser.element?.[0] || document.querySelector('#compendium-browser, .compendium-browser');
      if (!root) {
        console.warn(`${MODULE_ID} | Could not find browser root element`);
        return;
      }

      // Add encounter panel
      addEncounterPanelToRoot(root);

      // Pre-select sources (Bestiary 1-3)
      preselectSources(browser);

      // Inject role filter into the filter sidebar
      injectRoleFilterToSidebar(root);

      // Setup creature click handlers
      const panel = root.querySelector('#encounter-helper-panel');
      if (panel) {
        setupCreatureClickHandlers(root, panel);
      }
    }, 500);

  } catch (err) {
    console.error(`${MODULE_ID} | Failed to open bestiary tab:`, err);
    // Fallback: just render the browser
    await browser.render(true);
  }
}

/**
 * Add encounter panel to the browser root
 */
function addEncounterPanelToRoot(root) {
  if (!root) return;
  if (root.querySelector('#encounter-helper-panel')) return;

  const windowContent = root.querySelector('.window-content');
  if (windowContent) {
    const panel = createEncounterPanel();
    windowContent.appendChild(panel);
    setupEncounterPanelEvents(panel);
    updateEncounterPanel(panel);
    console.log(`${MODULE_ID} | Encounter panel added`);
  }
}

/**
 * Pre-select the allowed sources in the Compendium Browser (V13 Svelte API)
 * In V13, filterData is reactive ($state), so changes trigger automatic updates
 * We need to set both: options[key].selected = true AND selected.push(key)
 */
function preselectSources(browser, attempt = 0) {
  const maxAttempts = 30; // Try for ~15 seconds

  try {
    const bestiaryTab = browser.tabs?.bestiary;
    if (!bestiaryTab) {
      console.log(`${MODULE_ID} | Bestiary tab not found`);
      return;
    }

    const filterData = bestiaryTab.filterData;
    if (!filterData) {
      if (attempt < maxAttempts) {
        console.log(`${MODULE_ID} | No filterData yet, retrying... (${attempt + 1}/${maxAttempts})`);
        setTimeout(() => preselectSources(browser, attempt + 1), 500);
        return;
      }
      console.log(`${MODULE_ID} | No filterData after ${maxAttempts} attempts`);
      return;
    }

    const sourceFilter = filterData.source;
    if (!sourceFilter) {
      console.log(`${MODULE_ID} | No source filter found`);
      return;
    }

    // Check if options are loaded (they're empty during compendium loading)
    const optionCount = sourceFilter.options ? Object.keys(sourceFilter.options).length : 0;

    if (optionCount === 0) {
      if (attempt < maxAttempts) {
        console.log(`${MODULE_ID} | Source options not loaded yet, retrying... (${attempt + 1}/${maxAttempts})`);
        setTimeout(() => preselectSources(browser, attempt + 1), 500);
        return;
      } else {
        console.log(`${MODULE_ID} | Source options still empty after ${maxAttempts} attempts`);
        return;
      }
    }

    console.log(`${MODULE_ID} | Source options loaded: ${optionCount} sources available`);
    console.log(`${MODULE_ID} | Available source keys:`, Object.keys(sourceFilter.options));

    // Find matching options - prefer exact key match, fallback to exact label match
    const matchingKeys = [];
    for (const [key, opt] of Object.entries(sourceFilter.options)) {
      const label = opt.label || '';

      // Method 1: Exact key match (slugified names like 'pathfinder-bestiary')
      if (ALLOWED_SOURCES.includes(key)) {
        matchingKeys.push(key);
        console.log(`${MODULE_ID} | Matched by key: "${key}"`);
        continue;
      }

      // Method 2: Exact label match (display names like 'Pathfinder Bestiary')
      if (ALLOWED_SOURCE_LABELS.includes(label)) {
        matchingKeys.push(key);
        console.log(`${MODULE_ID} | Matched by label: "${label}" (key: ${key})`);
      }
    }

    if (matchingKeys.length === 0) {
      console.log(`${MODULE_ID} | No matching sources found.`);
      console.log(`${MODULE_ID} | Looking for keys:`, ALLOWED_SOURCES);
      console.log(`${MODULE_ID} | Or labels:`, ALLOWED_SOURCE_LABELS);
      return;
    }

    // V13 Svelte: Set both the checkbox option.selected AND add to selected array
    // This is critical - both must be set for the filter to work AND show in UI
    for (const key of matchingKeys) {
      // Set the option as selected (for UI checkboxes)
      if (sourceFilter.options[key]) {
        sourceFilter.options[key].selected = true;
      }
    }

    // Set the selected array (for filter logic)
    // In V13, selected is an array of keys
    if (Array.isArray(sourceFilter.selected)) {
      // Clear first, then add our selections
      sourceFilter.selected.length = 0;
      sourceFilter.selected.push(...matchingKeys);
    } else {
      sourceFilter.selected = [...matchingKeys];
    }

    console.log(`${MODULE_ID} | Pre-selected ${matchingKeys.length} sources:`, matchingKeys);
    console.log(`${MODULE_ID} | sourceFilter.selected is now:`, sourceFilter.selected);

  } catch (err) {
    console.error(`${MODULE_ID} | Failed to pre-select sources:`, err);
  }
}

// ============================================================================
// Inject Role Badges
// ============================================================================

function injectRoleBadges(root) {
  if (!roleData || Object.keys(roleData).length === 0) {
    console.log(`${MODULE_ID} | No role data loaded, skipping badge injection`);
    return;
  }
  if (!root) return;

  // Find all creature entries in the result list
  // V13 PF2E structure: ul.result-list > li (no data-entry-uuid on items)
  const resultList = root.querySelector('ul.result-list');
  let items = resultList ? resultList.querySelectorAll('li') : [];

  if (items.length === 0) {
    // Fallback: try other selectors
    items = root.querySelectorAll('[data-entry-uuid]');
  }
  if (items.length === 0) {
    items = root.querySelectorAll('.result-list li, ul li');
  }

  let injectedCount = 0;

  items.forEach(item => {
    // Skip if already processed
    if (item.querySelector('.role-badge')) return;

    // Get creature name from the name element or first anchor
    const nameEl = item.querySelector('.name') || item.querySelector('a');
    if (!nameEl) return;

    let name = nameEl.textContent?.trim();
    if (!name) return;

    // Clean up name (remove level suffix if present)
    name = name.replace(/\s*[-–]\s*\d+\s*$/, '').trim();

    const role = roleData[name];
    if (!role || role === 'Unknown') return;

    // Create role badge
    const badge = document.createElement('span');
    badge.className = `role-badge role-${role.toLowerCase().replace(/[^a-z]/g, '-')}`;
    badge.textContent = ROLE_DISPLAY[role] || role;

    // Add tooltip handlers
    const roleLower = role.toLowerCase();
    const tooltipText = ROLE_TOOLTIPS[roleLower] || role;

    badge.addEventListener('mouseenter', (e) => {
      showRoleTooltip(tooltipText, e);
    });
    badge.addEventListener('mousemove', (e) => {
      moveRoleTooltip(e);
    });
    badge.addEventListener('mouseleave', () => {
      hideRoleTooltip();
    });

    // STRATEGY: Find where rarity tags are (COMMON, UNCOMMON, RARE) and insert there
    // PF2E uses .tag elements for traits and rarity
    // We want to insert AFTER any existing tags but BEFORE the level

    // Look for existing tags in the item
    const existingTags = item.querySelectorAll('.tag');

    if (existingTags.length > 0) {
      // Insert after the last tag
      const lastTag = existingTags[existingTags.length - 1];
      lastTag.after(badge);
      injectedCount++;
    } else {
      // No tags found - look for a tags container
      const tagsContainer = item.querySelector('.tags, .traits');
      if (tagsContainer) {
        tagsContainer.appendChild(badge);
        injectedCount++;
      } else {
        // Last resort: insert after the name element
        // Make sure we don't mess with the level by being careful about position
        nameEl.after(badge);
        injectedCount++;
      }
    }
  });

  if (injectedCount > 0) {
    console.log(`${MODULE_ID} | Injected ${injectedCount} role badges`);
  }
}

// ============================================================================
// Encounter Panel
// ============================================================================

function createEncounterPanel() {
  const panel = document.createElement('div');
  panel.className = 'encounter-panel';
  panel.id = 'encounter-helper-panel';

  panel.innerHTML = `
    <div class="encounter-header">
      <div class="party-config">
        <label>
          <span>Party Lvl</span>
          <input type="number" class="party-level" value="${partyLevel}" min="-1" max="25">
        </label>
        <label>
          <span>Size</span>
          <input type="number" class="party-size" value="${partySize}" min="1" max="8">
        </label>
        <button class="xp-mode-toggle ${usePwL ? 'pwl' : 'standard'}" type="button">
          ${usePwL ? 'PwL' : 'Std'}
        </button>
      </div>
      <div class="encounter-summary">
        <span class="total-xp">0 XP</span>
        <span class="difficulty difficulty-trivial">Trivial</span>
      </div>
    </div>
    <div class="selected-creatures">
      <span class="empty-message">Click creatures to add to encounter</span>
    </div>
    <div class="encounter-actions">
      <button class="add-to-combat" type="button" disabled>
        <i class="fas fa-swords"></i> Add to Combat
      </button>
      <button class="clear-encounter" type="button" disabled>
        <i class="fas fa-trash"></i> Clear
      </button>
    </div>
  `;
  return panel;
}

function updateEncounterPanel(panel) {
  if (!panel) return;

  const totalXP = getTotalXP();
  const difficulty = getDifficulty(totalXP, partySize, usePwL);

  panel.querySelector('.total-xp').textContent = `${totalXP} XP`;

  const diffEl = panel.querySelector('.difficulty');
  diffEl.textContent = difficulty.charAt(0).toUpperCase() + difficulty.slice(1);
  diffEl.className = `difficulty difficulty-${difficulty}`;

  const listEl = panel.querySelector('.selected-creatures');
  if (selectedCreatures.length === 0) {
    listEl.innerHTML = '<span class="empty-message">Click creatures to add to encounter</span>';
  } else {
    const grouped = {};
    selectedCreatures.forEach((c, idx) => {
      if (!grouped[c.name]) {
        grouped[c.name] = { ...c, count: 0, indices: [] };
      }
      grouped[c.name].count++;
      grouped[c.name].indices.push(idx);
    });

    listEl.innerHTML = Object.values(grouped).map(c => {
      const xp = calculateXP(c.level, partyLevel, usePwL);
      const roleClass = c.role ? `role-${c.role.toLowerCase().replace(/[^a-z]/g, '-')}` : '';
      const roleHtml = c.role ? `<span class="creature-role role-badge ${roleClass}">${ROLE_DISPLAY[c.role] || c.role}</span>` : '';
      return `
        <div class="selected-creature" data-indices="${c.indices.join(',')}">
          <span class="creature-name">${c.name}</span>
          ${roleHtml}
          <span class="creature-count">${c.count > 1 ? `×${c.count}` : ''}</span>
          <span class="creature-level">Lvl ${c.level}</span>
          <span class="creature-xp">${xp * c.count} XP</span>
          <button class="remove-creature" type="button" title="Remove one">
            <i class="fas fa-minus"></i>
          </button>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.remove-creature').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const indices = btn.closest('.selected-creature').dataset.indices.split(',').map(Number);
        selectedCreatures.splice(indices[indices.length - 1], 1);
        updateEncounterPanel(panel);
      });
    });

    // Add tooltip handlers to role badges
    listEl.querySelectorAll('.creature-role').forEach(badge => {
      const creatureDiv = badge.closest('.selected-creature');
      const indices = creatureDiv?.dataset.indices?.split(',').map(Number) || [];
      if (indices.length === 0) return;

      const creature = selectedCreatures[indices[0]];
      if (!creature?.role) return;

      const roleLower = creature.role.toLowerCase();
      const tooltipText = ROLE_TOOLTIPS[roleLower] || creature.role;

      badge.addEventListener('mouseenter', (e) => {
        showRoleTooltip(tooltipText, e);
      });
      badge.addEventListener('mousemove', (e) => {
        moveRoleTooltip(e);
      });
      badge.addEventListener('mouseleave', () => {
        hideRoleTooltip();
      });
    });
  }

  const hasCreatures = selectedCreatures.length > 0;
  panel.querySelector('.add-to-combat').disabled = !hasCreatures;
  panel.querySelector('.clear-encounter').disabled = !hasCreatures;
}

function setupEncounterPanelEvents(panel) {
  panel.querySelector('.party-level').addEventListener('change', (e) => {
    partyLevel = parseInt(e.target.value) || 5;
    updateEncounterPanel(panel);
  });

  panel.querySelector('.party-size').addEventListener('change', (e) => {
    partySize = parseInt(e.target.value) || 4;
    updateEncounterPanel(panel);
  });

  panel.querySelector('.xp-mode-toggle').addEventListener('click', (e) => {
    usePwL = !usePwL;
    e.target.textContent = usePwL ? 'PwL' : 'Std';
    e.target.className = `xp-mode-toggle ${usePwL ? 'pwl' : 'standard'}`;
    updateEncounterPanel(panel);
  });

  panel.querySelector('.add-to-combat').addEventListener('click', async () => {
    await addToCombat();
    updateEncounterPanel(panel);
  });

  panel.querySelector('.clear-encounter').addEventListener('click', () => {
    selectedCreatures = [];
    updateEncounterPanel(panel);
  });

}

// ============================================================================
// Role Filter in Compendium Browser Sidebar
// ============================================================================

/**
 * Inject role filter section into the Compendium Browser sidebar
 */
function injectRoleFilterToSidebar(root) {
  if (!root) return;

  // Check if already injected
  if (root.querySelector('.role-filter-section')) return;

  // V13 Svelte: The filter area is .control-area (see filters.svelte)
  // Also try legacy selectors for compatibility
  const sidebar = root.querySelector('.control-area, .content-box, .filters, aside');
  if (!sidebar) {
    console.log(`${MODULE_ID} | No sidebar/control-area found for role filter injection`);
    return;
  }
  console.log(`${MODULE_ID} | Found filter area:`, sidebar.className);

  // Build role filter HTML
  const roles = ['Artillery', 'Brute', 'Skirmisher', 'Lurker', 'Soldier', 'Controller', 'Leader'];
  const roleButtonsHtml = roles.map(role => {
    const roleClass = role.toLowerCase().replace(/[^a-z]/g, '-');
    const isActive = activeRoleFilters.has(role) ? 'active' : '';
    return `<button class="role-filter-btn role-${roleClass} ${isActive}" data-role="${role}" type="button">${role}</button>`;
  }).join('');

  // Create the filter section
  const filterSection = document.createElement('div');
  filterSection.className = 'role-filter-section';
  filterSection.innerHTML = `
    <div class="role-filter-header">
      <span class="filter-title">Roles</span>
      <button class="role-filter-clear" type="button" title="Clear">Clear</button>
    </div>
    <div class="role-filter-buttons">
      ${roleButtonsHtml}
    </div>
  `;

  // Insert at the top of the sidebar
  sidebar.insertBefore(filterSection, sidebar.firstChild);

  // Setup event handlers
  filterSection.querySelectorAll('.role-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const role = btn.dataset.role;
      if (activeRoleFilters.has(role)) {
        activeRoleFilters.delete(role);
        btn.classList.remove('active');
      } else {
        activeRoleFilters.add(role);
        btn.classList.add('active');
      }
      applyRoleFilters();
    });
  });

  filterSection.querySelector('.role-filter-clear')?.addEventListener('click', () => {
    activeRoleFilters.clear();
    filterSection.querySelectorAll('.role-filter-btn').forEach(b => b.classList.remove('active'));
    applyRoleFilters();
  });

  console.log(`${MODULE_ID} | Role filter injected into sidebar`);
}

/**
 * Apply role filters to hide/show creatures in the browser
 * Uses CSS classes instead of inline styles (Svelte-safe)
 */
function applyRoleFilters() {
  const root = document.querySelector('.compendium-browser');
  if (!root) {
    console.log(`${MODULE_ID} | applyRoleFilters: No browser root found`);
    return;
  }
  if (!roleData) {
    console.log(`${MODULE_ID} | applyRoleFilters: No roleData loaded`);
    return;
  }

  // First, ensure our filter CSS rule exists
  ensureRoleFilterCSS();

  // V13 PF2E structure: ul.result-list > li
  const resultList = root.querySelector('ul.result-list');
  let items = resultList ? resultList.querySelectorAll('li') : [];
  if (items.length === 0) {
    items = root.querySelectorAll('[data-entry-uuid]');
  }
  if (items.length === 0) {
    items = root.querySelectorAll('.result-list li, ul li');
  }

  console.log(`${MODULE_ID} | applyRoleFilters: Found ${items.length} items, activeFilters: ${[...activeRoleFilters].join(', ') || 'none'}`);

  let visibleCount = 0;
  let hiddenCount = 0;
  let noRoleCount = 0;

  items.forEach(item => {
    // Get creature name
    const nameEl = item.querySelector('.name') || item.querySelector('a');
    let name = nameEl?.textContent?.trim();
    if (!name) return;

    // Clean up name
    name = name.replace(/\s*[-–]\s*\d+\s*$/, '').trim();

    const creatureRole = roleData[name];

    // If no filters active, show all
    if (activeRoleFilters.size === 0) {
      item.classList.remove('role-filtered-hidden');
      visibleCount++;
      return;
    }

    // If creature has one of the active roles, show it
    if (creatureRole && activeRoleFilters.has(creatureRole)) {
      item.classList.remove('role-filtered-hidden');
      visibleCount++;
    } else {
      item.classList.add('role-filtered-hidden');
      hiddenCount++;
      if (!creatureRole) noRoleCount++;
    }
  });

  console.log(`${MODULE_ID} | Role filter result: ${visibleCount} visible, ${hiddenCount} hidden (${noRoleCount} without role data)`);
}

/**
 * Ensure our role filter CSS is injected into the document
 */
function ensureRoleFilterCSS() {
  if (document.getElementById('encounter-helper-role-filter-css')) return;

  const style = document.createElement('style');
  style.id = 'encounter-helper-role-filter-css';
  style.textContent = `
    .role-filtered-hidden {
      display: none !important;
    }
  `;
  document.head.appendChild(style);
  console.log(`${MODULE_ID} | Role filter CSS injected`);
}

// ============================================================================
// Image Preview (hover to enlarge)
// ============================================================================

let previewElement = null;
let roleTooltipElement = null;

/**
 * Create or get the preview element
 */
function getPreviewElement() {
  if (!previewElement) {
    previewElement = document.createElement('div');
    previewElement.className = 'creature-image-preview';
    previewElement.innerHTML = '<img src="" alt="Preview">';
    document.body.appendChild(previewElement);
  }
  return previewElement;
}

/**
 * Create or get the role tooltip element
 */
function getRoleTooltipElement() {
  if (!roleTooltipElement) {
    roleTooltipElement = document.createElement('div');
    roleTooltipElement.className = 'eh-role-tooltip';
    document.body.appendChild(roleTooltipElement);
  }
  return roleTooltipElement;
}

/**
 * Show role tooltip at mouse position
 * @param {string} text - The tooltip text or HTML
 * @param {MouseEvent} event - The mouse event for positioning
 * @param {boolean} useHtml - If true, use innerHTML instead of textContent
 */
function showRoleTooltip(text, event, useHtml = false) {
  const tooltip = getRoleTooltipElement();
  if (useHtml) {
    tooltip.innerHTML = text;
  } else {
    tooltip.textContent = text;
  }

  // Position near mouse, but keep on screen
  const padding = 12;
  let x = event.clientX + padding;
  let y = event.clientY + padding;

  // Adjust if would go off right edge
  if (x + 250 > window.innerWidth) {
    x = event.clientX - 250 - padding;
  }

  // Adjust if would go off bottom edge
  if (y + 50 > window.innerHeight) {
    y = event.clientY - 50 - padding;
  }

  tooltip.style.left = `${x}px`;
  tooltip.style.top = `${y}px`;

  // Show with animation
  requestAnimationFrame(() => {
    tooltip.classList.add('visible');
  });
}

/**
 * Update role tooltip position
 */
function moveRoleTooltip(event) {
  if (roleTooltipElement?.classList.contains('visible')) {
    const padding = 12;
    let x = event.clientX + padding;
    let y = event.clientY + padding;

    if (x + 250 > window.innerWidth) {
      x = event.clientX - 250 - padding;
    }
    if (y + 50 > window.innerHeight) {
      y = event.clientY - 50 - padding;
    }

    roleTooltipElement.style.left = `${x}px`;
    roleTooltipElement.style.top = `${y}px`;
  }
}

/**
 * Hide role tooltip
 */
function hideRoleTooltip() {
  if (roleTooltipElement) {
    roleTooltipElement.classList.remove('visible');
  }
}

/**
 * Show image preview at mouse position
 */
function showImagePreview(imgSrc, event) {
  const preview = getPreviewElement();
  const img = preview.querySelector('img');

  // Set the image source
  img.src = imgSrc;

  // Position near mouse, but keep on screen
  const padding = 20;
  let x = event.clientX + padding;
  let y = event.clientY + padding;

  // Adjust if would go off right edge
  if (x + 220 > window.innerWidth) {
    x = event.clientX - 220 - padding;
  }

  // Adjust if would go off bottom edge
  if (y + 220 > window.innerHeight) {
    y = event.clientY - 220 - padding;
  }

  preview.style.left = `${x}px`;
  preview.style.top = `${y}px`;

  // Show with animation
  requestAnimationFrame(() => {
    preview.classList.add('visible');
  });
}

/**
 * Hide image preview
 */
function hideImagePreview() {
  if (previewElement) {
    previewElement.classList.remove('visible');
  }
}

/**
 * Setup image preview handlers for creature images
 *
 * V13 PF2E structure (from result-item.svelte):
 * <li draggable="true">
 *   <div class="image"><img src="..." loading="lazy" /></div>
 *   <div class="name">...</div>
 *   ...
 * </li>
 *
 * The <li> items do NOT have data-entry-uuid attribute.
 * Images are inside ul.result-list > li > .image > img
 */
function setupImagePreviewHandlers(root) {
  // Always get fresh root from DOM (Svelte may have re-rendered)
  const freshRoot = document.querySelector('.compendium-browser') || root;
  if (!freshRoot) return;

  // Find the result list - this is where the creature items are
  const resultList = freshRoot.querySelector('ul.result-list');
  if (!resultList) {
    console.log(`${MODULE_ID} | Image preview: No result-list found`);
    return;
  }

  // Find all images in the result list items
  // The structure is: li > div.image > img
  const images = resultList.querySelectorAll('li .image img');

  console.log(`${MODULE_ID} | Image preview: found ${images.length} images in result-list`);

  let setupCount = 0;
  let alreadySetupCount = 0;

  images.forEach(img => {
    if (img.dataset.previewSetup) {
      alreadySetupCount++;
      return;
    }

    img.dataset.previewSetup = 'true';
    setupCount++;

    // The parent .image div might be catching events, so we add to both
    const imageContainer = img.closest('.image');

    const showPreview = (e) => {
      // Get the full-size image source
      let imgSrc = img.src;
      // Try to get original source if it's a thumbnail
      if (img.dataset.src) {
        imgSrc = img.dataset.src;
      }
      showImagePreview(imgSrc, e);
    };

    const movePreview = (e) => {
      // Update position as mouse moves
      if (previewElement?.classList.contains('visible')) {
        const padding = 20;
        let x = e.clientX + padding;
        let y = e.clientY + padding;

        if (x + 220 > window.innerWidth) {
          x = e.clientX - 220 - padding;
        }
        if (y + 220 > window.innerHeight) {
          y = e.clientY - 220 - padding;
        }

        previewElement.style.left = `${x}px`;
        previewElement.style.top = `${y}px`;
      }
    };

    const hidePreview = () => {
      hideImagePreview();
    };

    // Add handlers to both the img and its container for better hit detection
    img.addEventListener('mouseenter', showPreview);
    img.addEventListener('mousemove', movePreview);
    img.addEventListener('mouseleave', hidePreview);

    // Also add to container if it exists
    if (imageContainer && imageContainer !== img) {
      imageContainer.addEventListener('mouseenter', showPreview);
      imageContainer.addEventListener('mousemove', movePreview);
      imageContainer.addEventListener('mouseleave', hidePreview);
    }
  });

  console.log(`${MODULE_ID} | Image preview setup: ${setupCount} new, ${alreadySetupCount} already done`);
}

// ============================================================================
// Add creature click handlers
// ============================================================================

function setupCreatureClickHandlers(root, panel) {
  if (!root || !panel) return;

  // Find creature items - V13 PF2E structure: ul.result-list > li
  const resultList = root.querySelector('ul.result-list');
  let items = resultList ? resultList.querySelectorAll('li') : [];

  if (items.length === 0) {
    // Fallback: try other selectors
    items = root.querySelectorAll('[data-entry-uuid]');
  }
  if (items.length === 0) {
    items = root.querySelectorAll('.result-list li, ul.directory-list li');
  }

  if (items.length === 0) {
    console.log(`${MODULE_ID} | No creature items found for click handlers`);
    return;
  }

  console.log(`${MODULE_ID} | Setting up click handlers for ${items.length} creature items`);

  items.forEach(item => {
    if (item.dataset.encounterHelper) return;
    item.dataset.encounterHelper = 'true';

    // Add a visual indicator that this is clickable
    item.style.cursor = 'pointer';

    item.addEventListener('click', (e) => {
      // Don't intercept if clicking on actual buttons
      if (e.target.closest('button')) return;

      // Allow ctrl+click or middle-click to open the creature sheet
      if (e.ctrlKey || e.metaKey || e.button === 1) return;

      // In encounter mode, clicking adds to encounter
      // User can ctrl+click to open the sheet
      e.preventDefault();
      e.stopPropagation();

      // Get UUID - try multiple sources
      let uuid = item.dataset.entryUuid;

      // If not on item, look for it on child elements
      if (!uuid) {
        const uuidEl = item.querySelector('[data-entry-uuid]') || item.querySelector('[data-uuid]');
        uuid = uuidEl?.dataset.entryUuid || uuidEl?.dataset.uuid;
      }

      // Try to get from a link
      if (!uuid) {
        const link = item.querySelector('a[data-uuid]');
        uuid = link?.dataset.uuid;
      }

      // Get name from name element
      const nameEl = item.querySelector('.name') || item.querySelector('a');
      const name = nameEl?.textContent?.trim();

      // Get level - look for .level element or extract from text
      const levelEl = item.querySelector('.level');
      let level = 0;
      if (levelEl) {
        const levelText = levelEl.textContent?.trim() || '0';
        level = parseInt(levelText.replace(/[^-\d]/g, '')) || 0;
      }

      // Get role from roleData
      const cleanName = name?.replace(/\s*[-–]\s*\d+\s*$/, '').trim();
      const role = roleData?.[cleanName] || null;

      console.log(`${MODULE_ID} | Creature clicked: ${name}, Level: ${level}, Role: ${role}, UUID: ${uuid}`);

      if (name) {
        // Add to encounter even without UUID (we'll handle it in addToCombat)
        selectedCreatures.push({ name: cleanName, level, uuid: uuid || null, role });
        updateEncounterPanel(panel);

        item.classList.add('creature-added');
        setTimeout(() => item.classList.remove('creature-added'), 300);

        console.log(`${MODULE_ID} | Added to encounter: ${name}`);
      } else {
        console.warn(`${MODULE_ID} | Missing name for item`);
      }
    }, true); // Use capture phase to intercept before other handlers
  });
}

// ============================================================================
// Add to Combat
// ============================================================================

async function addToCombat() {
  if (selectedCreatures.length === 0) return;

  // Check for active scene
  const scene = canvas.scene;
  if (!scene) {
    ui.notifications.warn('No active scene. Please open a scene first.');
    return;
  }

  // Create combat if needed
  if (!game.combat) {
    await Combat.create({ scene: scene.id });
  }

  const added = [];
  const tokenDataArray = [];

  for (const creature of selectedCreatures) {
    try {
      let doc = null;

      // Try to get document by UUID first
      if (creature.uuid) {
        doc = await fromUuid(creature.uuid);
      }

      // If no UUID or doc not found, search by name in bestiary compendiums
      if (!doc && creature.name) {
        console.log(`${MODULE_ID} | Searching for creature by name: ${creature.name}`);

        // Search in bestiary packs
        const bestiaryPacks = game.packs.filter(p =>
          p.documentName === 'Actor' &&
          (p.metadata.id.includes('bestiary') || p.metadata.id.includes('monster'))
        );

        for (const pack of bestiaryPacks) {
          const index = await pack.getIndex();
          const entry = index.find(e => e.name === creature.name);
          if (entry) {
            doc = await pack.getDocument(entry._id);
            console.log(`${MODULE_ID} | Found ${creature.name} in ${pack.metadata.id}`);
            break;
          }
        }
      }

      if (!doc) {
        console.warn(`${MODULE_ID} | Could not find creature: ${creature.name}`);
        continue;
      }

      // Import actor to world if from compendium
      let actor = doc;
      if (doc.pack) {
        const actorData = doc.toObject();
        const existingCount = added.filter(a => a.startsWith(doc.name)).length;
        if (existingCount > 0) {
          actorData.name = `${doc.name} ${existingCount + 1}`;
        }
        actor = await Actor.create(actorData);
        console.log(`${MODULE_ID} | Created actor: ${actor.name}`);
      }

      // Prepare token data for placement
      // Position tokens in a grid pattern starting from center
      const gridSize = scene.grid.size || 100;
      const centerX = (scene.dimensions?.sceneWidth || 2000) / 2;
      const centerY = (scene.dimensions?.sceneHeight || 2000) / 2;
      const offset = added.length;
      const col = offset % 5;
      const row = Math.floor(offset / 5);

      // Get token prototype data from actor
      const tokenData = await actor.getTokenDocument({
        x: centerX + (col * gridSize * 1.5),
        y: centerY + (row * gridSize * 1.5),
        hidden: true // Start hidden so GM can position them
      });

      tokenDataArray.push(tokenData.toObject());
      added.push(actor.name);
    } catch (err) {
      console.error(`${MODULE_ID} | Failed to prepare ${creature.name}:`, err);
    }
  }

  // Create all tokens at once
  if (tokenDataArray.length > 0) {
    try {
      const createdTokens = await scene.createEmbeddedDocuments('Token', tokenDataArray);
      console.log(`${MODULE_ID} | Created ${createdTokens.length} tokens`);

      // Add tokens to combat
      const combatantData = createdTokens.map(token => ({
        tokenId: token.id,
        sceneId: scene.id
      }));

      await game.combat.createEmbeddedDocuments('Combatant', combatantData);
      console.log(`${MODULE_ID} | Added ${combatantData.length} combatants`);

      ui.notifications.info(`Added ${added.length} creature(s) to combat (hidden on map)`);
      selectedCreatures = [];
    } catch (err) {
      console.error(`${MODULE_ID} | Failed to create tokens/combatants:`, err);
      ui.notifications.error('Failed to add creatures to combat. Check console for details.');
    }
  }
}

// ============================================================================
// Combat Tracker Button
// ============================================================================

function addCombatTrackerButton(html) {
  const header = html.querySelector('.combat-tracker-header, .encounter-controls, header, .directory-header');
  if (!header) return;
  if (header.querySelector('.encounter-helper-btn')) return;

  const btn = document.createElement('button');
  btn.className = 'encounter-helper-btn';
  btn.type = 'button';
  btn.innerHTML = '<i class="fas fa-book-open"></i>';
  btn.title = 'Open Encounter Builder';
  btn.style.cssText = 'margin-left: 4px; padding: 2px 6px;';

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openEncounterBuilder();
  });

  header.appendChild(btn);
}

// ============================================================================
// Process Compendium Browser
// ============================================================================

function processCompendiumBrowser(app, html) {
  const root = html instanceof HTMLElement ? html : html[0];
  if (!root) return;

  console.log(`${MODULE_ID} | Processing Compendium Browser, encounterMode: ${encounterMode}`);

  // Inject role filter into sidebar (only in encounter mode)
  if (encounterMode) {
    setTimeout(() => injectRoleFilterToSidebar(root), 200);
  }

  // Inject role badges and image preview with multiple attempts (Svelte renders asynchronously)
  const injectWithRetry = (attempts = 0) => {
    if (attempts > 5) return;

    injectRoleBadges(root);
    setupImagePreviewHandlers(root);

    // Check if we found any creatures, if not retry
    // V13 PF2E structure: ul.result-list > li
    const resultList = root.querySelector('ul.result-list');
    const items = resultList ? resultList.querySelectorAll('li') : root.querySelectorAll('[data-entry-uuid], .result-list li');
    if (items.length === 0 && attempts < 5) {
      setTimeout(() => injectWithRetry(attempts + 1), 200 * (attempts + 1));
    }
  };

  // Start injection attempts
  setTimeout(() => injectWithRetry(0), 100);

  // Only add encounter panel if in encounter mode
  if (encounterMode) {
    setTimeout(() => {
      // Check if panel already exists
      let panel = root.querySelector('#encounter-helper-panel');
      if (!panel) {
        const windowContent = root.querySelector('.window-content');
        if (windowContent) {
          panel = createEncounterPanel();
          windowContent.appendChild(panel);
          setupEncounterPanelEvents(panel);
          updateEncounterPanel(panel);
          console.log(`${MODULE_ID} | Encounter panel added`);
        }
      }

      // Setup click handlers
      if (panel) {
        setupCreatureClickHandlers(root, panel);
      }
    }, 400);
  }
}

// ============================================================================
// Module Initialization
// ============================================================================

Hooks.once('init', () => {
  console.log(`${MODULE_ID} | Initializing`);
});

Hooks.once('ready', async () => {
  console.log(`${MODULE_ID} | Ready`);
  await loadRoleData();
});

// ============================================================================
// Auto-add role traits when importing creatures
// ============================================================================

Hooks.on('preCreateActor', async (document, data, options, userId) => {
  // Only for NPCs
  if (document.type !== 'npc') return;
  // Only for current user
  if (userId !== game.user.id) return;

  // Load role data if needed
  if (!roleData) await loadRoleData();

  // Look up role
  const role = roleData?.[document.name];
  if (!role || role === 'Unknown' || role === 'Non-Combat') return;

  // Check if trait already exists
  const traits = document.system?.traits?.value || [];
  const roleTrait = role.toLowerCase();
  if (traits.includes(roleTrait)) return;

  // Add trait via updateSource (before creation)
  document.updateSource({
    'system.traits.value': [...traits, roleTrait]
  });

  console.log(`${MODULE_ID} | Added role trait '${roleTrait}' to ${document.name}`);
});

// ============================================================================
// Actor Directory Buttons - Add Roles & Toggle Indicators
// ============================================================================

Hooks.on('renderActorDirectory', async (app, html) => {
  const root = html instanceof HTMLElement ? html : html[0];
  if (!root) return;

  // Load role data if needed
  if (!roleData) await loadRoleData();

  // Find the header actions area (where Flatten All etc. buttons are)
  const headerActions = root.querySelector('.header-actions');
  if (!headerActions) return;

  // Check if buttons already exist
  if (!headerActions.querySelector('.eh-button-row')) {
    // Create a row container for our buttons (same structure as native buttons)
    const buttonRow = document.createElement('div');
    buttonRow.className = 'eh-button-row';

    // Create Add Roles button
    const addRolesBtn = document.createElement('button');
    addRolesBtn.type = 'button';
    addRolesBtn.className = 'eh-add-roles-btn';
    addRolesBtn.innerHTML = '<i class="fas fa-tags"></i> Add Roles';
    addRolesBtn.title = 'Add tactical role traits to all NPCs';
    addRolesBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      await bulkUpdateRoles();
    });
    buttonRow.appendChild(addRolesBtn);

    // Create Toggle Indicators button
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'eh-toggle-indicators-btn' + (showRoleIndicators ? ' active' : '');
    toggleBtn.innerHTML = '<i class="fas fa-eye"></i> Toggle Indicators';
    toggleBtn.title = 'Toggle role indicators';
    toggleBtn.addEventListener('click', (e) => {
      e.preventDefault();
      showRoleIndicators = !showRoleIndicators;
      toggleBtn.classList.toggle('active', showRoleIndicators);
      updateRoleIndicators(root);
    });
    buttonRow.appendChild(toggleBtn);

    headerActions.appendChild(buttonRow);
    console.log(`${MODULE_ID} | Added Actor Directory buttons`);
  }

  // Apply indicators if enabled
  if (showRoleIndicators) {
    updateRoleIndicators(root);
  }
});

/**
 * Update role indicators on all actor entries in the directory
 */
function updateRoleIndicators(root) {
  // Find all actor entries (li elements with data-document-id or similar)
  const actorEntries = root.querySelectorAll('.directory-item.document');

  actorEntries.forEach(entry => {
    // Remove existing indicator
    const existing = entry.querySelector('.eh-role-indicator');
    if (existing) existing.remove();

    if (!showRoleIndicators) return;

    // Get actor ID and find actor
    const actorId = entry.dataset.documentId || entry.dataset.entryId;
    if (!actorId) return;

    const actor = game.actors.get(actorId);
    if (!actor || actor.type !== 'npc') return;

    // Check for role trait first, then fall back to roleData lookup
    const traits = actor.system?.traits?.value || [];
    let role = null;

    // Check traits for role
    for (const trait of traits) {
      if (ROLE_TRAITS.includes(trait.toLowerCase())) {
        role = trait.toLowerCase();
        break;
      }
    }

    // Fall back to roleData lookup if no trait found
    if (!role && roleData) {
      const lookupRole = roleData[actor.name];
      if (lookupRole && lookupRole !== 'Unknown' && lookupRole !== 'Non-Combat') {
        role = lookupRole.toLowerCase();
      }
    }

    if (!role) return;

    // Create indicator bar
    const indicator = document.createElement('div');
    indicator.className = `eh-role-indicator role-${role}`;

    // Add tooltip handlers - show role name + tactical hint
    const roleName = role.charAt(0).toUpperCase() + role.slice(1);
    const tacticalHint = ROLE_TOOLTIPS[role] || '';
    const tooltipHtml = tacticalHint ? `<strong>${roleName}.</strong> ${tacticalHint}` : roleName;

    indicator.addEventListener('mouseenter', (e) => {
      showRoleTooltip(tooltipHtml, e, true); // true = use innerHTML
    });

    indicator.addEventListener('mousemove', (e) => {
      moveRoleTooltip(e);
    });

    indicator.addEventListener('mouseleave', () => {
      hideRoleTooltip();
    });

    // Insert at the beginning of the entry
    entry.style.position = 'relative';
    entry.insertBefore(indicator, entry.firstChild);
  });
}

// Combat Tracker button
Hooks.on('renderCombatTracker', (app, html) => {
  addCombatTrackerButton(html[0] || html);
});

// Compendium Browser hooks
Hooks.on('renderCompendiumBrowser', async (app, html) => {
  if (app.activeTab?.tabName !== 'bestiary') return;
  await loadRoleData();
  processCompendiumBrowser(app, html);
});

// When browser closes, reset encounter mode
Hooks.on('closeCompendiumBrowser', () => {
  encounterMode = false;
});

// Use MutationObserver to catch dynamic updates
Hooks.on('renderCompendiumBrowser', (app, html) => {
  const root = html instanceof HTMLElement ? html : html[0];
  if (!root) return;

  // Try to find the scrollable content area where results appear
  const windowContent = root.querySelector('.window-content');
  if (!windowContent) {
    console.log(`${MODULE_ID} | No window-content found for MutationObserver`);
    return;
  }

  console.log(`${MODULE_ID} | Setting up MutationObserver on window-content`);

  // Debounce to avoid too many calls
  let debounceTimer = null;

  const observer = new MutationObserver((mutations) => {
    // Clear previous timer
    if (debounceTimer) clearTimeout(debounceTimer);

    // Debounce badge injection and filter re-application
    debounceTimer = setTimeout(() => {
      console.log(`${MODULE_ID} | MutationObserver triggered, injecting badges and re-applying filters`);
      injectRoleBadges(root);
      setupImagePreviewHandlers(root);
      if (encounterMode) {
        const panel = root.querySelector('#encounter-helper-panel');
        if (panel) {
          setupCreatureClickHandlers(root, panel);
        }
        // Re-apply role filters after Svelte re-render
        if (activeRoleFilters.size > 0) {
          applyRoleFilters();
        }
      }
    }, 150);
  });

  observer.observe(windowContent, { childList: true, subtree: true });
});

// ============================================================================
// Bulk Update Roles
// ============================================================================

/**
 * Bulk update all NPCs with role traits from role-lookup.json
 * Call via: EncounterHelper.bulkUpdateRoles()
 */
async function bulkUpdateRoles() {
  if (!roleData) await loadRoleData();

  // Find NPCs without role traits
  const npcsToUpdate = game.actors.filter(a => {
    if (a.type !== 'npc') return false;
    const traits = a.system?.traits?.value || [];
    return !traits.some(t => ROLE_TRAITS.includes(t.toLowerCase()));
  });

  if (npcsToUpdate.length === 0) {
    ui.notifications.info('All NPCs already have role traits.');
    return;
  }

  const confirmed = await Dialog.confirm({
    title: 'Bulk Update Roles',
    content: `<p>Add tactical role traits to ${npcsToUpdate.length} NPCs?</p>`,
  });
  if (!confirmed) return;

  let updated = 0, notFound = 0;
  for (const actor of npcsToUpdate) {
    const role = roleData[actor.name];
    if (!role || role === 'Unknown' || role === 'Non-Combat') {
      notFound++;
      continue;
    }

    const traits = actor.system?.traits?.value || [];
    const roleTrait = role.toLowerCase();
    await actor.update({ 'system.traits.value': [...traits, roleTrait] });
    updated++;
  }

  ui.notifications.info(`Updated ${updated} NPCs. ${notFound} not found in database.`);
  console.log(`${MODULE_ID} | Bulk update complete: ${updated} updated, ${notFound} not found`);
}

// Debug API
Hooks.once('ready', () => {
  globalThis.EncounterHelper = {
    open: openEncounterBuilder,
    getRoles: () => roleData,
    getSelected: () => selectedCreatures,
    clear: () => { selectedCreatures = []; },
    calculateXP,
    bulkUpdateRoles,
    // Debug function to inspect DOM structure
    debugDOM: () => {
      const browser = document.querySelector('.compendium-browser');
      if (!browser) {
        console.log('No compendium browser found');
        return;
      }

      console.log('=== Compendium Browser DOM Debug ===');

      // Find all potential list items
      const allLi = browser.querySelectorAll('li');
      console.log(`Total <li> elements: ${allLi.length}`);

      if (allLi.length > 0) {
        console.log('First <li> structure:', allLi[0]);
        console.log('First <li> innerHTML:', allLi[0].innerHTML);
        console.log('First <li> classes:', allLi[0].className);
        console.log('First <li> dataset:', allLi[0].dataset);
      }

      // Find elements with data-entry-uuid
      const uuidEls = browser.querySelectorAll('[data-entry-uuid]');
      console.log(`Elements with data-entry-uuid: ${uuidEls.length}`);

      // Find the content area
      const sections = browser.querySelectorAll('section, div.tab, [role="tabpanel"]');
      console.log(`Sections/tabs found: ${sections.length}`);
      sections.forEach((s, i) => {
        console.log(`Section ${i}:`, s.className, s.id);
      });

      return { allLi, uuidEls, sections };
    }
  };
});
