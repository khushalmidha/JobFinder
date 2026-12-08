const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const sentence = value => /[.!?]$/.test(value) ? value : value + '.';
const tokens = value => new Set(clean(value).toLowerCase().match(/[a-z][a-z0-9+#.-]{2,}/g) || []);
const generic = new Set('about yourself your tell what share describe most relevant experience project projects one two built working with have role this example where skills explain'.split(' '));

function workLink(project, profile) {
  for (const [value, label] of [[project.url, project.name], [project.github, project.name], [profile.links?.portfolio, 'My portfolio'], [profile.links?.github, 'My GitHub profile']]) {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && !url.username && !url.password) return `${label}: ${url.href}`;
    } catch { /* Try the next reviewed URL. */ }
  }
  return '';
}

function featuredWorkDraft(context, profile, question) {
  const featured = /\b(?:show|tell|share|describe)\b.*\b(?:thing|project|something)\b.*\b(?:built|created|developed)\b/.test(question) &&
    /\b(?:link|github|demo|why)\b/.test(question);
  const curiosity = /\bcurious\b/.test(question) && /\b(?:rabbit hole|recently|explored)\b/.test(question);
  if (!featured && !curiosity) return null;
  const interests = /\branking\b|\bretrieval\b|\brag\b|recommendation/i;
  const work = (profile.projects || []).flatMap(project => {
    const name = clean(project.name);
    const detail = clean(project.one_line) || clean(project.bullets?.[0]);
    return name && detail && detail.length <= 500 ? [{ project, name, detail }] : [];
  });
  if (curiosity) {
    const example = work.find(({ detail }) => /\branking\b|\branker\b|recommendation/i.test(detail));
    if (!example) return null;
    return {
      answer: [
        `While working on ${example.name}, I got curious about what makes a ranking system surface a useful result first.`,
        sentence(example.detail),
        'The question I would keep exploring is how to tell whether a ranking change helps readers find more relevant results.'
      ].join('\n'),
      sources: [`${example.name} on reviewed resume · confirm this is the topic you want to share`]
    };
  }
  const role = clean(context.descriptionText) + ' ' + question;
  const example = (/\b(?:ai|ml|ranking|retrieval)\b/.test(role.toLowerCase()) && work.find(({ detail }) => interests.test(detail))) || work[0];
  if (!example) return null;
  const link = workLink(example.project, profile);
  const purpose = clean(example.project.purpose);
  const contextLine = interests.test(example.detail) && /news|articles/i.test(example.detail)
    ? 'The problem it tackles is helping readers find useful stories and ask questions about the coverage.'
    : '';
  return {
    answer: [`One project I built is ${example.name}.`, sentence(example.detail), purpose ? sentence(purpose) : contextLine, link].filter(Boolean).join('\n'),
    sources: [`${example.name} on reviewed resume`]
  };
}

export function resumeBulletDraft(context, profile) {
  if (context.inputType !== 'textarea') return null;
  const question = clean(context.labelText).toLowerCase();
  const instructions = clean(context.descriptionText).toLowerCase();
  if (!/\bbullets?\b|\bbullet points?\b/.test(question + ' ' + instructions) ||
      /\b(?:why|references?|compensation|salary|years|authorization|failure|challenges?)\b/.test(question)) return null;
  const projects = /\bprojects?\b/.test(question);
  const experience = /\b(?:experience|internships?)\b/.test(question);
  if (!projects && !experience) return null;
  const ignored = new Set('list key briefly summarize give write points point bullets bullet three short describe please resume about and the for'.split(' '));
  const topics = [...tokens(question)].filter(word => !generic.has(word) && !ignored.has(word) && word !== 'internship');
  const items = [
    ...(projects ? (profile.projects || []).map(entry => [clean(entry.name), clean(entry.one_line || entry.bullets?.[0])]) : []),
    ...(experience ? (profile.experience || []).map(entry => [clean(entry.company), clean(entry.bullets?.[0])]) : [])
  ].filter(([name, fact]) => name && fact && fact.length <= 500 &&
      (!topics.length || topics.some(topic => tokens(name + ' ' + fact).has(topic)))).slice(0, 2);
  return items.length ? {
    answer: items.map(([name, fact]) => `• ${name}: ${sentence(fact)}`).join('\n'),
    sources: items.map(([name]) => `${name} on reviewed resume`)
  } : null;
}

function careerPreferenceDraft(profile) {
  const preferences = profile.preferences || {};
  const roles = Array.isArray(preferences.roles) ? preferences.roles.map(clean).filter(Boolean).slice(0, 4) : [];
  const tracks = Array.isArray(preferences.tracks) ? preferences.tracks.map(clean).filter(Boolean).slice(0, 4) : [];
  if (!roles.length && !tracks.length) return null;
  const focus = roles.length ? sentence('I am looking for ' + roles.join(' or ') + ' opportunities') : '';
  const interests = tracks.length ? sentence('I am particularly interested in ' + tracks.join(', ')) : '';
  const avoid = clean(preferences.roles_to_avoid);
  return { answer: [focus, interests, avoid ? sentence('I would prefer to avoid ' + avoid) : 'My priority is hands-on work in those areas.'].filter(Boolean).join(' '),
    sources: ['Reviewed career preferences'] };
}

function projectReflectionDraft(profile) {
  const examples = (profile.projects || []).flatMap(project => {
    const name=clean(project.name), detail=clean(project.one_line || project.bullets?.[0]);
    return name && detail && detail.length <= 500 ? [{project,name,detail}] : [];
  });
  const example=examples.find(({project})=>clean(project.contribution)) || examples[0];
  if (!example) return null;
  const {project,name,detail}=example;
  const purpose=clean(project.purpose);
  const contribution=clean(project.contribution);
  const details=[`One project I am proud of working on is ${name}.`,sentence(detail)];
  if (purpose) details.push(sentence('The goal was ' + purpose));
  if (contribution) details.push(sentence('My contribution was ' + contribution));
  return {answer:details.join(' '),sources:[`${name} on reviewed resume`]};
}

export function resumeAnswerDraft(context, profile) {
  const { labelText, descriptionText } = context;
  const question = clean(labelText).toLowerCase();
  if (context.inputType === 'textarea') {
    if (/\b(?:what (?:are you|do you) look(?:ing)? for|what (?:do you|would you like to) want)\b.*\b(?:next|new|future)\b.*\b(?:role|job|position)\b/.test(question))
      return careerPreferenceDraft(profile);
    if (/\bprojects?\b.*\bproud\b|\bproud\b.*\bprojects?\b/.test(question) &&
        /\b(?:describe|tell|share|worked on|built)\b/.test(question)) return projectReflectionDraft(profile);
    const featured = featuredWorkDraft(context, profile, question);
    if (featured) return featured;
  }
  if (!question || /why|motivat|goal|prefer|weakness|failure|conflict|leadership|challenge|time when/i.test(question)) return null;
  const introduction = /about yourself|introduce yourself|professional summary/.test(question);
  const experience = /experience|internship/.test(question);
  const project = /project|something you (?:built|developed)/.test(question);
  if (!introduction && !experience && !project) return null;
  const guidance = clean(descriptionText).split(/(?:what you built|your contribution|how you evaluated|what you learned)/i)[0];
  const topics = [...tokens(question + ' ' + guidance)].filter(word => !generic.has(word));
  const examples = [
    ...(project && !experience ? [] : (profile.experience || []).flatMap(entry => {
      const title = clean(entry.title), company = clean(entry.company);
      return title && company ? (entry.bullets || []).map(fact => ({
        prefix: `During my internship at ${company} as ${title}, I`, fact: clean(fact), source: `${company} internship`
      })) : [];
    })),
    ...(experience && !project && !introduction ? [] : (profile.projects || []).flatMap(entry => {
      const name = clean(entry.name);
      return name ? (entry.bullets?.length ? entry.bullets : [entry.one_line]).map(fact => ({
        prefix: `One project I worked on was ${name}`, fact: clean(fact), source: `${name} project`
      })) : [];
    }))
  ].filter(entry => entry.fact && entry.fact.length <= 500).map(entry => {
    const words = tokens(entry.fact + ' ' + entry.source);
    return { ...entry, score: topics.filter(word => words.has(word)).length };
  }).sort((a, b) => b.score - a.score);
  const example = examples[0];
  const degree = clean(profile.degree);
  const major = clean(profile.major);
  const college = clean(profile.college);
  const intro = introduction && degree && major && college ? `I'm pursuing a ${degree} in ${major} at ${college}.` : '';
  if (!introduction && topics.length && !example?.score) return null;
  if (!example) return intro ? { answer: intro, sources: ['Education on reviewed resume'] } : null;
  const action = example.fact.replace(/^(Built|Developed|Designed|Implemented|Created|Worked|Led|Improved|Integrated|Added)\b/, verb => verb.toLowerCase());
  const detail = example.prefix.endsWith(', I') && action !== example.fact
    ? sentence(example.prefix + ' ' + action)
    : `${example.prefix.replace(/, I$/, '')}. ${sentence(example.fact)}`;
  return { answer: [intro, detail].filter(Boolean).join(' '), sources: [example.source + ' on reviewed resume'] };
}
