<?php

/*
 * Email uniqueness, applied by App\Support\EmailGuard (validation rule
 * UniqueSystemEmail, model trait EnforcesUniqueEmail, hand-written checks).
 *
 * tenant: 'branch' — unique inside one branch (the same address may be reused
 *                    in another branch). Organisation-level records (branch_id
 *                    NULL, e.g. a client admin) are unique across their whole
 *                    organisation. See EmailGuard for the exact rule.
 *         'client' — unique inside one organisation.
 *         'global' — unique across the whole system.
 *
 * tenant_column / branch_column: the column holding the client / branch id
 * (default client_id / branch_id; null when the table has none).
 */

return [
    'scopes' => [
        'login' => [
            'label'   => 'another user account',
            'tenant'  => 'branch',
            'sources' => [
                ['table' => 'users', 'column' => 'email', 'soft_deletes' => true, 'where' => ['email_active' => true]],
            ],
        ],

        'employee' => [
            'label'   => 'another employee',
            'tenant'  => 'branch',
            'sources' => [
                ['table' => 'employees', 'column' => 'email',          'soft_deletes' => true],
                ['table' => 'employees', 'column' => 'official_email', 'soft_deletes' => true],
            ],
        ],

        'candidate' => [
            'label'   => 'another candidate or onboarding invite',
            'tenant'  => 'branch',
            'sources' => [
                ['table' => 'candidates',                   'column' => 'email',         'soft_deletes' => true],
                ['table' => 'employee_onboarding_invites',  'column' => 'invitee_email', 'soft_deletes' => false],
            ],
        ],

        'organisation' => [
            'label'   => 'an organisation or branch contact address',
            'tenant'  => 'branch',
            'sources' => [
                ['table' => 'clients',  'column' => 'email', 'soft_deletes' => true, 'tenant_column' => 'id', 'branch_column' => null],
                ['table' => 'branches', 'column' => 'email', 'soft_deletes' => true, 'branch_column' => 'id'],
            ],
        ],

        'person' => [
            'label'   => 'a user account or employee',
            'tenant'  => 'branch',
            'sources' => [
                ['table' => 'users',     'column' => 'email',          'soft_deletes' => true, 'where' => ['email_active' => true]],
                ['table' => 'employees', 'column' => 'email',          'soft_deletes' => true],
                ['table' => 'employees', 'column' => 'official_email', 'soft_deletes' => true],
            ],
        ],

        'customer' => [
            'label'   => 'another customer',
            'tenant'  => 'branch',
            'sources' => [
                ['table' => 'customers', 'column' => 'primary_email', 'soft_deletes' => true],
            ],
        ],

        'consignee' => [
            'label'   => 'another consignee',
            'tenant'  => 'branch',
            'sources' => [
                ['table' => 'consignees', 'column' => 'primary_email', 'soft_deletes' => true],
            ],
        ],

        'vendor' => [
            'label'   => 'another vendor or supplier',
            'tenant'  => 'branch',
            'sources' => [
                ['table' => 'vendors',       'column' => 'primary_email', 'soft_deletes' => true],
                ['table' => 'p2p_suppliers', 'column' => 'email',         'soft_deletes' => true],
            ],
        ],
    ],
];
