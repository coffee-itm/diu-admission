// Faculties → departments → programs (ported from v1 src/lib/constants.js PROGRAMS, grouped into DIU faculties).
export const ORG = [
  {
    code: 'FSIT',
    name: 'Faculty of Science & Information Technology',
    departments: [
      {
        code: 'CSE',
        name: 'Department of Computer Science & Engineering',
        programs: [{ code: 'CSE', name: 'B.Sc. in Computer Science & Engineering' }],
      },
      {
        code: 'SWE',
        name: 'Department of Software Engineering',
        programs: [{ code: 'SWE', name: 'B.Sc. in Software Engineering' }],
      },
    ],
  },
  {
    code: 'FE',
    name: 'Faculty of Engineering',
    departments: [
      {
        code: 'EEE',
        name: 'Department of Electrical & Electronic Engineering',
        programs: [{ code: 'EEE', name: 'B.Sc. in Electrical & Electronic Engineering' }],
      },
      {
        code: 'ARCH',
        name: 'Department of Architecture',
        programs: [{ code: 'ARCH', name: 'B.Arch. in Architecture' }],
      },
    ],
  },
  {
    code: 'FAHS',
    name: 'Faculty of Allied Health Sciences',
    departments: [
      { code: 'PHARM', name: 'Department of Pharmacy', programs: [{ code: 'PHARM', name: 'B.Pharm. in Pharmacy' }] },
      { code: 'NURS', name: 'Department of Nursing', programs: [{ code: 'NURSING', name: 'B.Sc. in Nursing' }] },
    ],
  },
  {
    code: 'FBE',
    name: 'Faculty of Business & Entrepreneurship',
    departments: [
      {
        code: 'BA',
        name: 'Department of Business Administration',
        programs: [{ code: 'BBA', name: 'BBA in Business Administration' }],
      },
      {
        code: 'ACC',
        name: 'Department of Accounting',
        programs: [{ code: 'ACC', name: 'B.Sc. in Accounting & Information Systems' }],
      },
      {
        code: 'THM',
        name: 'Department of Tourism & Hospitality Management',
        programs: [{ code: 'THM', name: 'B.Sc. in Tourism & Hospitality Management' }],
      },
      {
        code: 'ITM',
        name: 'Department of Information Technology Management',
        programs: [{ code: 'ITM', name: 'B.Sc. in Information Technology Management' }],
      },
    ],
  },
  {
    code: 'FHSS',
    name: 'Faculty of Humanities & Social Science',
    departments: [
      { code: 'ENG', name: 'Department of English', programs: [{ code: 'ENG', name: 'B.A. (Hons.) in English' }] },
      { code: 'LAW', name: 'Department of Law', programs: [{ code: 'LAW', name: 'LL.B. (Hons.) in Law' }] },
      {
        code: 'JMC',
        name: 'Department of Journalism & Mass Communication',
        programs: [{ code: 'JMC', name: 'B.A. (Hons.) in Journalism & Mass Communication' }],
      },
    ],
  },
] as const
