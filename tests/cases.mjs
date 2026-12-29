// Each query returns one column. Use an ordered array for visible or changed keys,
// [] for zero rows and null for an explicit permission error (SQLSTATE 42501).
const notes = 'select id from demo.notes order by id';
const files = "select bucket_id || '/' || name from storage.objects order by 1";
const boards = 'select workspace from demo.boards order by workspace';
const memberships = 'select workspace from demo.members order by workspace';
const insertNote = "insert into demo.notes values ('new','blue',auth.uid(),'New') returning id";
const insertFile =
  "insert into storage.objects values ('private','blue/new.txt',auth.uid()::text) returning name";
const editBoard =
  "update demo.boards set headline='Update' where workspace='blue' returning workspace";
const change = "update demo.notes set body='Edited' where id='n4' returning id";

export const people = {
  Guest: '',
  Mina: '00000000-0000-4000-8000-000000000001',
  Leo: '00000000-0000-4000-8000-000000000002',
  Noor: '00000000-0000-4000-8000-000000000003',
};

export const scenarios = [
  {
    title: 'Signed out',
    actor: 'Guest',
    checks: [
      ['No memberships', memberships, []],
      ['No private notes', notes, []],
      ['No workspace boards', boards, []],
      ['No file metadata', files, []],
      ['Cannot add a note', insertNote, null],
    ],
  },
  {
    title: 'Private notes',
    actor: 'Mina',
    checks: [
      ['Only own notes across both teams', notes, ['n1', 'n2']],
      ['Create an own note', insertNote, ['new']],
      [
        'Edit an own note',
        "update demo.notes set body='Revised' where id='new' returning body",
        ['Revised'],
      ],
      [
        'Cannot edit a teammate’s note',
        "update demo.notes set body='Revised' where id='n3' returning id",
        [],
      ],
      ['Cannot delete a teammate’s note', "delete from demo.notes where id='n3' returning id", []],
      [
        'Cannot assign another author',
        `insert into demo.notes values ('other','blue','${people.Leo}','Draft') returning id`,
        null,
      ],
      [
        'Cannot change ownership',
        `update demo.notes set author='${people.Leo}' where id='n1' returning id`,
        null,
      ],
      ['Delete an own note', "delete from demo.notes where id='new' returning id", ['new']],
      ['Only original notes remain', notes, ['n1', 'n2']],
    ],
  },
  {
    title: 'File metadata',
    actor: 'Mina',
    checks: [
      [
        'Only own private files, excluding archive',
        files,
        ['private/blue/outline.txt', 'private/gold/sketch.txt'],
      ],
      ['Register an own file', insertFile, ['blue/new.txt']],
      [
        'Cannot register a file without a team folder',
        "insert into storage.objects values ('private','new.txt',auth.uid()::text) returning name",
        null,
      ],
      [
        'Cannot write to the archive',
        "insert into storage.objects values ('archive','blue/new.txt',auth.uid()::text) returning name",
        null,
      ],
      [
        'Cannot register for another owner',
        `insert into storage.objects values ('private','blue/other.txt','${people.Noor}') returning name`,
        null,
      ],
      [
        'Cannot remove a teammate’s file',
        "delete from storage.objects where name='blue/draft.txt' returning name",
        [],
      ],
      [
        'Remove an own file',
        "delete from storage.objects where name='blue/new.txt' returning name",
        ['blue/new.txt'],
      ],
    ],
  },
  {
    title: 'Scoped admin rights',
    actor: 'Mina',
    checks: [
      ['Only own memberships', memberships, ['blue', 'gold']],
      ['Both boards visible', boards, ['blue', 'gold']],
      [
        'Gold admin can edit Gold',
        "update demo.boards set headline='Changed' where workspace='gold' returning workspace",
        ['gold'],
      ],
      ['Gold admin cannot edit Blue', editBoard, []],
      [
        'Cannot change membership roles',
        "update demo.members set is_admin=true where workspace='blue' returning workspace",
        null,
      ],
    ],
  },
  {
    title: 'Workspace boundaries',
    actor: 'Leo',
    checks: [
      ['Only Blue board visible', boards, ['blue']],
      ['Blue headline stayed unchanged', 'select headline from demo.boards', ['Blue news']],
      ['Blue admin can edit Blue', editBoard, ['blue']],
      ['Admin sees only own notes', notes, ['n3']],
      ['Admin sees only own files', files, ['private/blue/draft.txt']],
      [
        'Cannot add a note in Gold',
        "insert into demo.notes values ('foreign','gold',auth.uid(),'Draft') returning id",
        null,
      ],
      [
        'Cannot add a file in Gold',
        "insert into storage.objects values ('private','gold/new.txt',auth.uid()::text) returning name",
        null,
      ],
    ],
  },
  {
    title: 'Before removal',
    actor: 'Noor',
    checks: [
      ['Can read the shared update', 'select headline from demo.boards', ['Update']],
      ['Own note visible', notes, ['n4']],
      ['Own note editable', change, ['n4']],
      ['Own file visible', files, ['private/blue/review.txt']],
    ],
  },
  {
    title: 'After removal',
    actor: 'Noor',
    // The fixture owner changes membership. No data rows are deleted.
    setup: `delete from demo.members where workspace='blue' and person='${people.Noor}';`,
    checks: [
      ['Membership gone', memberships, []],
      ['Board no longer visible', boards, []],
      ['Existing note no longer visible', notes, []],
      ['Same edit now changes zero rows', change, []],
      ['Existing file no longer visible', files, []],
      [
        'Cannot delete previous file',
        "delete from storage.objects where name='blue/review.txt' returning name",
        [],
      ],
      ['Cannot create notes', insertNote, null],
      ['Cannot register files', insertFile, null],
    ],
  },
  {
    title: 'Membership restored',
    actor: 'Noor',
    setup: `insert into demo.members values ('blue','${people.Noor}',false);`,
    checks: [
      ['Original note visible again', notes, ['n4']],
      ['Earlier edit preserved', 'select body from demo.notes', ['Edited']],
      ['File survived removal', files, ['private/blue/review.txt']],
      ['Rejoining does not grant admin rights', editBoard, []],
    ],
  },
];
