/* Kashta Pro Max: the setup planner. The catalogue of things you can place, and the original plan.
   Loads after content.js (adds its wording to KPM.i18n) and before app.js.
   The board is 1200 x 860 units, seen from above. x and y are the centre of each thing; r is degrees clockwise. */
(() => {
  const K = window.KPM;

  // w, h: footprint. z: what sits on top of what. max: how many one layout may hold. glow: radius of its light. seats: people it holds.
  const types = {
    rug:     { w: 300, h: 300, z: 0, max: 2,  name: { en: 'Rug', ar: 'سجادة', kw: 'زولية' } },
    wind:    { w: 280, h: 22,  z: 1, max: 8,  name: { en: 'Windbreak', ar: 'رواق' } },
    sofa:    { w: 200, h: 88,  z: 2, max: 8,  seats: 3, name: { en: 'Majlis seat', ar: 'جلسة أرضية', kw: 'جلسة' } },
    chair:   { w: 60,  h: 60,  z: 3, max: 16, seats: 1, name: { en: 'Chair', ar: 'كرسي' } },
    fire:    { w: 96,  h: 96,  z: 3, max: 2,  glow: 235, name: { en: 'Firepit', ar: 'موقد النار', kw: 'الدوّة' } },
    car:     { w: 80,  h: 176, z: 3, max: 10, name: { en: 'Car', ar: 'سيارة' } },
    izbah:   { w: 130, h: 62,  z: 3, max: 2,  name: { en: 'Izbah', ar: 'العزبة' } },
    grill:   { w: 110, h: 62,  z: 3, max: 2,  name: { en: 'Grill', ar: 'شواية', kw: 'منقلة' } },
    table:   { w: 110, h: 62,  z: 3, max: 3,  name: { en: 'Table', ar: 'طاولة' } },
    ice:     { w: 84,  h: 54,  z: 3, max: 3,  name: { en: 'Icebox', ar: 'صندوق الثلج', kw: 'آيس بوكس' } },
    box:     { w: 110, h: 70,  z: 3, max: 3,  name: { en: 'Gear box', ar: 'صندوق الأغراض', kw: 'صندوق العدّة' } },
    lamp:    { w: 110, h: 110, z: 4, max: 3,  glow: 205, name: { en: 'Light pole', ar: 'عمود إنارة', kw: 'كشّاف' } },
    torch:   { w: 40,  h: 40,  z: 4, max: 6,  glow: 115, name: { en: 'Torch', ar: 'شعلة' } },
    lantern: { w: 34,  h: 34,  z: 4, max: 16, glow: 72,  name: { en: 'Lantern', ar: 'فانوس', kw: 'فنر' } }
  };

  // The plan from the group chat, redrawn so it can be moved around.
  const original = [
    { t: 'wind', x: 430, y: 150, r: 0 }, { t: 'wind', x: 710, y: 150, r: 0 },
    { t: 'wind', x: 282, y: 300, r: 90 }, { t: 'wind', x: 282, y: 580, r: 90 },
    { t: 'rug', x: 600, y: 470, r: 0 }, { t: 'fire', x: 600, y: 470, r: 0 },
    { t: 'sofa', x: 470, y: 232, r: 0 }, { t: 'sofa', x: 690, y: 232, r: 0 },
    { t: 'sofa', x: 352, y: 392, r: 270 }, { t: 'sofa', x: 352, y: 612, r: 270 },
    { t: 'chair', x: 800, y: 340, r: 270, v: 1 }, { t: 'chair', x: 800, y: 405, r: 270, v: 0 }, { t: 'chair', x: 800, y: 470, r: 270, v: 1 },
    { t: 'chair', x: 800, y: 535, r: 270, v: 0 }, { t: 'chair', x: 800, y: 600, r: 270, v: 1 },
    { t: 'chair', x: 495, y: 682, r: 0, v: 1 }, { t: 'chair', x: 565, y: 682, r: 0, v: 0 }, { t: 'chair', x: 635, y: 682, r: 0, v: 1 }, { t: 'chair', x: 705, y: 682, r: 0, v: 0 },
    { t: 'lamp', x: 905, y: 405, r: 0 }, { t: 'torch', x: 945, y: 665, r: 0 },
    { t: 'grill', x: 905, y: 175, r: 0 }, { t: 'table', x: 1025, y: 175, r: 0 },
    { t: 'box', x: 140, y: 772, r: 0 }, { t: 'ice', x: 255, y: 774, r: 0 }, { t: 'izbah', x: 372, y: 772, r: 0 },
    { t: 'car', x: 470, y: 58, r: 90, v: 0 }, { t: 'car', x: 740, y: 58, r: 90, v: 1 },
    { t: 'car', x: 105, y: 300, r: 0, v: 1 }, { t: 'car', x: 105, y: 520, r: 0, v: 0 },
    { t: 'car', x: 1095, y: 330, r: 0, v: 0 }, { t: 'car', x: 1095, y: 550, r: 0, v: 2 },
    { t: 'lantern', x: 352, y: 58 }, { t: 'lantern', x: 858, y: 58 },
    { t: 'lantern', x: 58, y: 170 }, { t: 'lantern', x: 58, y: 410 }, { t: 'lantern', x: 58, y: 650 },
    { t: 'lantern', x: 1142, y: 205 }, { t: 'lantern', x: 1142, y: 440 }, { t: 'lantern', x: 1142, y: 675 },
    { t: 'lantern', x: 460, y: 772 }, { t: 'lantern', x: 845, y: 150 }
  ];

  // Claude's entry. Chairs in a ring round the fire, the izbah at the head of it, and one chair out by the cars for work talk.
  const claude = [
    { t: 'wind', x: 460, y: 140, r: 0 }, { t: 'wind', x: 740, y: 140, r: 0 },
    { t: 'rug', x: 600, y: 440, r: 0 }, { t: 'fire', x: 600, y: 440, r: 0 },
    { t: 'izbah', x: 600, y: 240, r: 0 },
    { t: 'chair', x: 790, y: 440, r: 270, v: 0 }, { t: 'chair', x: 734, y: 574, r: 315, v: 1 }, { t: 'chair', x: 600, y: 630, r: 0, v: 0 },
    { t: 'chair', x: 466, y: 574, r: 45, v: 1 }, { t: 'chair', x: 410, y: 440, r: 90, v: 0 }, { t: 'chair', x: 466, y: 306, r: 135, v: 1 },
    { t: 'chair', x: 734, y: 306, r: 225, v: 1 },
    { t: 'sofa', x: 250, y: 440, r: 270 }, { t: 'sofa', x: 950, y: 440, r: 90 },
    { t: 'car', x: 90, y: 190, r: 0, v: 0 }, { t: 'car', x: 90, y: 410, r: 0, v: 1 }, { t: 'car', x: 90, y: 630, r: 0, v: 2 },
    { t: 'car', x: 1110, y: 190, r: 0, v: 2 }, { t: 'car', x: 1110, y: 410, r: 0, v: 1 }, { t: 'car', x: 1110, y: 630, r: 0, v: 0 },
    { t: 'grill', x: 425, y: 790, r: 0 }, { t: 'table', x: 545, y: 790, r: 0 }, { t: 'ice', x: 652, y: 792, r: 0 }, { t: 'box', x: 760, y: 790, r: 0 },
    { t: 'lamp', x: 865, y: 650, r: 0 }, { t: 'torch', x: 335, y: 650, r: 0 },
    { t: 'lantern', x: 300, y: 140 }, { t: 'lantern', x: 900, y: 140 }, { t: 'lantern', x: 250, y: 290 }, { t: 'lantern', x: 950, y: 290 },
    { t: 'lantern', x: 250, y: 590 }, { t: 'lantern', x: 950, y: 590 }, { t: 'lantern', x: 600, y: 715 }, { t: 'lantern', x: 1040, y: 800 },
    { t: 'chair', x: 1100, y: 795, r: 180, v: 1 } // the work-talk chair
  ];

  // Made-up layouts for ?demo, so there is something on the board to look at.
  function sample(kind) {
    const base = original.map(o => ({ ...o }));
    if (kind === 'wall') { // cars parked as a second windbreak, majlis on three sides
      let c = 0;
      return base.filter(o => !(o.t === 'chair' && o.x === 800)).map(o => {
        if (o.t === 'car') { const i = c++; return { ...o, x: 78 + (i % 2) * 98, y: 250 + Math.floor(i / 2) * 200, r: 0 }; }
        if (o.t === 'lamp') return { ...o, x: 965, y: 300 };
        return o;
      }).concat([{ t: 'sofa', x: 848, y: 392, r: 90 }, { t: 'sofa', x: 848, y: 612, r: 90 }]);
    }
    let c = 0; // 'row': every car along the top, the kitchen down by the fire
    return base.map(o => {
      if (o.t === 'car') { const i = c++; return { ...o, x: 170 + i * 172, y: 58, r: 90 }; }
      if (o.t === 'grill') return { ...o, x: 930, y: 772 };
      if (o.t === 'table') return { ...o, x: 1050, y: 772 };
      if (o.t === 'lantern' && o.y === 58) return { ...o, y: 800, x: o.x + 260 };
      return o;
    });
  }

  K.layout = { size: [1200, 860], types, original, originalBy: 'mohammed-m', claude, sample };

  const words = {
    en: {
      'jump.layout': 'Setup',
      'lay.title': 'The setup.', 'lay.sub': 'One guy sent a picture. We made it a simulator.',
      'lay.orig': 'The original', 'lay.origBy': "{name}'s plan", 'lay.by': "{name}'s layout", 'lay.yours': 'Yours',
      'lay.mine': 'Your layout', 'lay.unsaved': 'Not saved yet',
      'lay.ai': 'Claude', 'lay.aiBy': "Claude's layout", 'lay.aiTag': 'Nobody asked',
      'lay.stats': '{c} cars, {s} seats for {m} people',
      'lay.v.orig': 'Respect. Now watch this.',
      'lay.v.claude': 'A perfect circle. The izbah gets the best spot. The lonely chair is for work talk.',
      'lay.v.nofire': 'No fire. This is a parking lot.',
      'lay.v.rugcar': 'A car is parked on the rug. Bold.',
      'lay.v.nocars': 'No cars. Enjoy the walk.',
      'lay.v.dealer': '{c} cars for {m} people. Is this a dealership?',
      'lay.v.noizbah': 'No izbah. Mohammad has been informed.',
      'lay.v.standing': "Someone's standing. Probably whoever's late.",
      'lay.v.lonely': 'One chair is very far from the fire. We all know whose.',
      'lay.v.ok': 'Approved by the fire.',
      'lay.rearrange': 'Rearrange this one', 'lay.editMine': 'Edit my layout',
      'lay.viewHint': 'Tap “{btn}” to move things.',
      'lay.pick': 'Drag anything. Tap it to turn, copy or remove it.',
      'lay.add': 'Add to the camp',
      'lay.rotate': 'Turn', 'lay.dup': 'Copy', 'lay.del': 'Remove', 'lay.undo': 'Undo',
      'lay.save': 'Save as my layout', 'lay.saving': 'Saving…', 'lay.cancel': 'Cancel', 'lay.cancelAsk': 'Discard changes?',
      'lay.restart': 'Start again from the original',
      'lay.saved': 'Saved. The committee will pretend to consider it.',
      'lay.max': "That's enough of those for one desert.", 'lay.full': 'The camp is full. Remove something first.'
    },
    ar: {
      'jump.layout': 'المخطط',
      'lay.title': 'مخطط الجلسة.', 'lay.sub': 'أحدهم أرسل صورة. فحوّلناها إلى محاكي.',
      'lay.orig': 'الأصلي', 'lay.origBy': 'مخطط {name}', 'lay.by': 'مخطط {name}', 'lay.yours': 'مخططك',
      'lay.mine': 'مخططك', 'lay.unsaved': 'لم يُحفظ بعد',
      'lay.ai': 'كلود', 'lay.aiBy': 'مخطط كلود', 'lay.aiTag': 'لم يطلبه أحد',
      'lay.stats': '{c} سيارات، و{s} مقعداً لـ{m} شخصاً',
      'lay.v.orig': 'كل الاحترام. والآن شاهدوا هذا.',
      'lay.v.claude': 'دائرة مثالية. العزبة في أفضل مكان. والكرسي الوحيد لمن يتحدث عن العمل.',
      'lay.v.nofire': 'لا توجد نار. هذا موقف سيارات.',
      'lay.v.rugcar': 'هناك سيارة واقفة على السجادة. جرأة.',
      'lay.v.nocars': 'لا توجد سيارات. استمتعوا بالمشي.',
      'lay.v.dealer': '{c} سيارات لـ{m} شخصاً. هل هذا معرض سيارات؟',
      'lay.v.noizbah': 'لا توجد عزبة. تم إبلاغ محمد.',
      'lay.v.standing': 'أحدهم سيبقى واقفاً. غالباً من سيتأخر.',
      'lay.v.lonely': 'هناك كرسي بعيد جداً عن النار. وكلنا نعرف صاحبه.',
      'lay.v.ok': 'معتمد من النار.',
      'lay.rearrange': 'أعد ترتيب هذا المخطط', 'lay.editMine': 'عدّل مخططي',
      'lay.viewHint': 'اضغط «{btn}» لتحريك الأشياء.',
      'lay.pick': 'اسحب أي شيء. واضغط عليه لتدويره أو نسخه أو حذفه.',
      'lay.add': 'أضف إلى المخيّم',
      'lay.rotate': 'تدوير', 'lay.dup': 'نسخ', 'lay.del': 'حذف', 'lay.undo': 'تراجع',
      'lay.save': 'احفظه باسمي', 'lay.saving': 'جارٍ الحفظ…', 'lay.cancel': 'إلغاء', 'lay.cancelAsk': 'تجاهل التعديلات؟',
      'lay.restart': 'ابدأ من المخطط الأصلي',
      'lay.saved': 'تم الحفظ. اللجنة ستتظاهر بدراسته.',
      'lay.max': 'هذا العدد يكفي لبرّ واحد.', 'lay.full': 'المخيّم امتلأ. احذف شيئاً أولاً.'
    },
    kw: {
      'lay.sub': 'واحد طرّش صورة. وإحنا سوّيناها محاكي.',
      'lay.aiTag': 'محد طلبه',
      'lay.unsaved': 'للحين ما انحفظ',
      'lay.stats': '{c} سيايير، و{s} مقعد حق {m} شخص',
      'lay.v.orig': 'كفو. والحين شوفوا هذا.',
      'lay.v.claude': 'دائرة مضبوطة. العزبة بأحسن مكان. والكرسي اللي بروحه حق اللي يسولف عن الدوام.',
      'lay.v.nofire': 'ماكو نار. هذا موقف سيايير.',
      'lay.v.rugcar': 'في سيارة واقفة على الزولية. جريء.',
      'lay.v.nocars': 'ماكو سيايير. استانسوا بالمشي.',
      'lay.v.dealer': '{c} سيايير حق {m} شخص. هذا معرض سيايير؟',
      'lay.v.noizbah': 'ماكو عزبة. بلّغنا محمد.',
      'lay.v.standing': 'واحد بيتم واقف. أكيد اللي بيتأخر.',
      'lay.v.lonely': 'في كرسي وايد بعيد عن النار. وكلنا ندري حق منو.',
      'lay.v.ok': 'معتمد من النار.',
      'lay.rearrange': 'رتّبه على كيفك', 'lay.editMine': 'عدّل مخططي',
      'lay.viewHint': 'اضغط «{btn}» عشان تحرّك الأغراض.',
      'lay.pick': 'اسحب أي شي. واضغط عليه عشان تدوّره أو تنسخه أو تشيله.',
      'lay.add': 'زيد على المخيّم',
      'lay.rotate': 'دوّر', 'lay.dup': 'انسخ', 'lay.del': 'شيل', 'lay.undo': 'رجّع',
      'lay.save': 'احفظه باسمي', 'lay.saving': 'قاعد ينحفظ…', 'lay.cancel': 'كنسل', 'lay.cancelAsk': 'تلغي تعديلاتك؟',
      'lay.restart': 'ابدأ من المخطط الأصلي',
      'lay.saved': 'انحفظ. اللجنة بتسوّي روحها تدرسه.',
      'lay.max': 'هالعدد يكفي حق بر واحد.', 'lay.full': 'المخيّم ترس. شيل شي أول.'
    }
  };
  Object.keys(words).forEach(l => Object.assign(K.i18n[l], words[l]));
})();
