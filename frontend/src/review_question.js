// What the review tab asks. Every task becomes one question with at most three
// answers. An answer says what to store and, when there is something to fix,
// what to open next. No page code here; texts are [Arabic, English].
//
// save: confirmed (a real problem, still open), dismissed (nothing to fix) or unsure.
// next: edit (the tag form), edit-other (the form without the suggested value),
//       add (the form for a new mosque) or outside (iD or JOSM).
// drawn: the question is about the outline on the map.

const UNSURE = { save: 'unsure', text: ['لا أستطيع التحديد', 'I can’t tell'] };
const fine = (ar, en) => ({ save: 'dismissed', text: [ar, en] });
const wrong = (ar, en, next = 'outside') => ({ save: 'confirmed', text: [ar, en], next });

const ISSUES = {
  duplicate_poi: {
    drawn: true,
    ask: ['هل المبنى والنقطة داخله للمسجد نفسه؟', 'Do the building and the point inside it show the same mosque?'],
    answers: [wrong('نعم، للمسجد نفسه', 'Yes, the same mosque'), fine('لا، مسجدان مختلفان', 'No, two different ones'), UNSURE],
    todo: ['انقل وسوم النقطة إلى المبنى، ثم احذف النقطة.', 'Move the point’s tags to the building, then delete the point.'],
  },
  missing_amenity: {
    ask: ['هل يُستخدم هذا المبنى مسجداً الآن؟', 'Is this building in use as a mosque?'],
    hint: ['المبنى مسجّل كمسجد، لكن ينقصه وسم مكان العبادة.', 'It is mapped as a mosque building but not as a place of worship.'],
    answers: [wrong('نعم، مسجد', 'Yes, it’s a mosque', 'edit'), fine('لا', 'No'), UNSURE],
  },
  ml_geometry_anomaly: {
    drawn: true,
    ask: ['هل الحدود المرسومة تطابق المبنى في الصورة؟', 'Does the drawn outline match the building in the image?'],
    hint: ['شكل المبنى المرسوم غير معتاد لمسجد.', 'The drawn shape is unusual for a mosque.'],
    answers: [fine('نعم، تطابقه', 'Yes, it matches'), wrong('لا، تحتاج إلى تصحيح', 'No, it needs fixing'), UNSURE],
    todo: ['صحّح حدود المبنى حسب الصورة.', 'Correct the outline to match the image.'],
  },
  size_too_small: {
    drawn: true,
    ask: ['هل تغطي الحدود المرسومة مبنى المسجد كاملاً؟', 'Does the drawn outline cover the whole mosque building?'],
    answers: [fine('نعم، كاملاً', 'Yes, all of it'), wrong('لا، المبنى أكبر', 'No, the building is bigger'), UNSURE],
    todo: ['وسّع الحدود لتغطي المبنى كاملاً.', 'Extend the outline to cover the whole building.'],
  },
  size_too_large: {
    drawn: true,
    ask: ['هل الحدود المرسومة لمبنى المسجد وحده؟', 'Is the drawn outline only the mosque building?'],
    hint: ['قد تشمل الحدود الساحة أو مباني مجاورة.', 'It may include the yard or neighbouring buildings.'],
    answers: [fine('نعم، للمبنى وحده', 'Yes, only the building'), wrong('لا، تشمل أكثر منه', 'No, it includes more'), UNSURE],
    todo: ['اجعل الحدود لمبنى المسجد وحده.', 'Limit the outline to the mosque building.'],
  },
  qibla_deviation: {
    drawn: true,
    ask: ['هل اتجاه الحدود المرسومة مثل اتجاه المبنى في الصورة؟', 'Does the drawn outline point the same way as the building in the image?'],
    hint: ['اتجاه الحدود بعيد عن القبلة.', 'The outline points well away from the Qibla.'],
    answers: [fine('نعم، الاتجاه نفسه', 'Yes, the same way'), wrong('لا، الرسم مائل', 'No, the drawing is turned'), UNSURE],
    todo: ['صحّح حدود المبنى حسب الصورة.', 'Correct the outline to match the image.'],
  },
  missing_name: {
    ask: ['هل تعرف اسم هذا المسجد؟', 'Do you know this mosque’s name?'],
    answers: [wrong('نعم، أعرفه', 'Yes, I know it'), fine('ليس له اسم', 'It has no name'), { ...UNSURE, text: ['لا أعرف', 'I don’t know'] }],
    todo: ['اكتب الاسم العربي في وسم name.', 'Write the Arabic name in the name tag.'],
  },
  missing_name_en: {
    ask: ['هل تعرف اسمه بالإنجليزية؟', 'Do you know its English name?'],
    answers: [wrong('نعم، أكتبه', 'Yes, I’ll write it', 'edit-other'), { ...UNSURE, text: ['لا أعرف', 'I don’t know'] }],
  },
  missing_denom: {
    ask: ['هل تعرف مذهب هذا المسجد؟', 'Do you know this mosque’s denomination?'],
    answers: [wrong('نعم، أختاره', 'Yes, I’ll choose it', 'edit'), { ...UNSURE, text: ['لا أعرف', 'I don’t know'] }],
  },
  building_yes: {
    ask: ['هل بُني هذا المبنى مسجداً؟', 'Was this building built as a mosque?'],
    hint: ['نوع المبنى المسجّل عام: building=yes.', 'Its building type is only the general building=yes.'],
    answers: [wrong('نعم، بُني مسجداً', 'Yes, built as a mosque', 'edit'), fine('لا، مبنى لغرض آخر', 'No, built for something else'), UNSURE],
  },
  mapped_as_node: {
    ask: ['هل ترى مبنى المسجد في الصورة؟', 'Can you see the mosque’s building in the image?'],
    hint: ['المسجد مسجّل كنقطة دون حدود المبنى.', 'The mosque is mapped as a point, without its building.'],
    answers: [wrong('نعم، أراه', 'Yes, I see it'), fine('ليس له مبنى مستقل', 'It has no building of its own'), UNSURE],
    todo: ['ارسم حدود المبنى وانقل الوسوم إليها.', 'Draw the building’s outline and move the tags to it.'],
  },
  stale_data: {
    ask: ['هل ما زال المسجد في مكانه؟', 'Is the mosque still there?'],
    hint: ['لم يُعدَّل منذ أكثر من خمس سنوات.', 'Nobody has edited it for over five years.'],
    answers: [fine('نعم، ما زال', 'Yes, it is'), wrong('لا، أُزيل أو تغيّر', 'No, it’s gone or changed'), UNSURE],
    todo: ['حدّث المكان حسب ما تراه.', 'Update the place to match what you see.'],
  },
  outdated_tags: {
    ask: ['هل نحدّث وسومه القديمة؟', 'Shall we update its old tags?'],
    hint: ['سترى التغيير كاملاً قبل رفعه.', 'You see the full change before it is uploaded.'],
    answers: [wrong('نعم، حدّثها', 'Yes, update them', 'edit'), fine('لا، اتركها', 'No, leave them'), UNSURE],
  },
};

const ADD = {
  todo: ['ضع الدبوس على المبنى، ثم أكمل النموذج.', 'Put the pin on the building, then complete the form.'],
};

/** facts: { suggestedName, issueTitle: [ar, en], name: [ar, en] } */
export function questionFor(task, issue, facts = {}) {
  if (task.kind === 'qa') {
    if (issue === 'missing_name_en' && facts.suggestedName) {
      const name = facts.suggestedName;
      return {
        ask: [`هل «${name}» اسمه الصحيح بالإنجليزية؟`, `Is “${name}” its right English name?`],
        hint: ['الاسم مقترح آلياً من الاسم العربي.', 'Suggested automatically from the Arabic name.'],
        answers: [wrong('نعم، أضفه', 'Yes, add it', 'edit'), wrong('لا، أكتب غيره', 'No, I’ll write another', 'edit-other'), UNSURE],
      };
    }
    return ISSUES[issue] || {
      ask: ['هل هذه المشكلة صحيحة؟', 'Is this a real problem?'],
      hint: facts.issueTitle,
      answers: [wrong('نعم', 'Yes'), fine('لا', 'No'), UNSURE],
    };
  }
  if (task.kind === 'change') {
    const deleted = task.props.kind === 'deleted';
    return {
      ask: deleted ? ['حُذف هذا المكان من الخريطة. هل الحذف صحيح؟', 'This place was deleted from the map. Was that right?']
        : ['هل هذا التعديل صحيح؟', 'Is this edit right?'],
      answers: [fine('نعم، صحيح', 'Yes, it’s right'), wrong('لا، أبلغ عنه', 'No, flag it', null), UNSURE],
    };
  }
  if (task.kind === 'ai') {
    return {
      ask: ['هل المبنى المحدد مسجد؟', 'Is the outlined building a mosque?'],
      hint: ['ابحث عن مئذنة أو قبة أو اتجاه نحو القبلة.', 'Look for a minaret, a dome or an alignment with the Qibla.'],
      answers: [wrong('نعم، مسجد', 'Yes, a mosque', 'add'), fine('لا، ليس مسجداً', 'No, not a mosque'), UNSURE],
      ...ADD,
    };
  }
  if (task.kind === 'wiki') {
    const [ar, en] = facts.name;
    return {
      ask: [`هل يقع «${ar}» هنا فعلاً؟`, `Is “${en}” really here?`],
      hint: ['موقعه من ويكي بيانات. تأكد أنه غير مسجّل باسم آخر.', 'The location comes from Wikidata. Check that it isn’t mapped under another name.'],
      answers: [wrong('نعم، أضفه', 'Yes, add it', 'add'), fine('لا، أو مسجّل مسبقاً', 'No, or already mapped'), UNSURE],
      ...ADD,
    };
  }
  return {
    ask: ['هل ترى هنا مسجداً غير مسجّل على الخريطة؟', 'Do you see a mosque here that isn’t on the map?'],
    hint: ['منطقة فيها طرق، وأقرب مسجد مسجّل يبعد عنها أكثر من 750 م.', 'This block has roads, but the nearest mapped mosque is more than 750 m away.'],
    answers: [wrong('نعم، أراه', 'Yes, I see one', 'add'), fine('لا يوجد مسجد', 'No, there isn’t one'), UNSURE],
    ...ADD,
  };
}
