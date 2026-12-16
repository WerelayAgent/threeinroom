const SERVER = 'threeinroom.165-245-192-37.sslip.io';
const sameHost = location.hostname === SERVER;

export default {
  server: sameHost ? location.host : SERVER,
  secure: sameHost ? location.protocol === 'https:' : true,
  links: [{ label: 'Official X account', handle: 'x.com/threeinroom', href: 'https://x.com/threeinroom', icon: 'x' }],
  coin: 'CcemirVocVF4vcs5kPRk9zpGeKrwkNKHSzJs6wxnpump',
};
