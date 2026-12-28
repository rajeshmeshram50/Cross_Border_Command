<?php

namespace App\Http\Controllers\Concerns;

use App\Models\ClmAuthority;
use App\Support\ClmDocCode;
use App\Support\MasterVisibility;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

trait ImportsClmDocMaster
{
    use ClmImportSheet;

    /** Sheet headers and API keys for the three document masters. */
    private const DOC_IMPORT_HEADERS = [
        'status' => 'status',
        'name' => 'name', 'kyc document name' => 'name', 'dd document name' => 'name', 'licence name' => 'name', 'license name' => 'name', 'trade licence name' => 'name',
        'authority' => 'authority', 'issuing authority' => 'authority', 'issuing authorities' => 'authority',
        'validity' => 'validity', 'expiry' => 'validity', 'validity/expiry' => 'validity',
    ];

    protected function importClmDocRows(
        Request $request,
        string $modelClass,
        string $prefix,
        string $validityCol,
        string $label
    ) {
        $user = $request->user();
        if (!$user) abort(401);
        if (!$user->client_id) {
            return response()->json(['status' => false, 'message' => 'No tenant context for this user'], 403);
        }

        if ($early = $this->prepareImportRows($request, self::DOC_IMPORT_HEADERS)) return $early;

        $request->validate($this->importRowsRule(), $this->importRowsMessages());
        @set_time_limit(300);

        $authScoped = [];
        foreach ($this->clmVisibleAuthorities($user, $request->integer('branch_id') ?: null)->get(['id', 'name', 'status']) as $a) {
            $authScoped[mb_strtolower(trim((string) $a->name))] = ['id' => (string) $a->id, 'status' => (string) $a->status];
        }
        $authByName = array_map(fn ($a) => $a['id'], $authScoped);
        $authStatus = array_column($authScoped, 'status', 'id');
        $warnings = [];

        $existing = $modelClass::query();
        MasterVisibility::applyReadScope($existing, $user, $user->branch_id ?: null);
        $key = fn ($n) => mb_strtolower(trim((string) $n));
        $seen = [];
        foreach ($existing->get(['name']) as $e) $seen[$key($e->name)] = true;

        $imported = [];
        $failed   = [];
        $valid    = [];

        foreach (array_values($this->normaliseImportRows($request->input('rows'), self::DOC_IMPORT_HEADERS)) as $i => $r) {
            $r     = is_array($r) ? $r : [];
            $rowNo = (int) ($r['row'] ?? $i + 2);
            $name  = trim((string) ($r['name'] ?? ''));
            $auth  = trim((string) ($r['authority'] ?? ''));
            $valid_= trim((string) ($r['validity'] ?? ''));
            $st    = $this->importStatus($r['status'] ?? '');

            $fail = function (string $reason) use (&$failed, $rowNo, $name, $auth, $valid_) {
                $failed[] = ['row' => $rowNo, 'name' => $name, 'authority' => $auth, 'validity' => $valid_, 'reason' => $reason];
            };

            if ($name === '')               { $fail('Name is required'); continue; }
            if (mb_strlen($name) > 255)     { $fail('Name exceeds 255 characters'); continue; }
            if ($auth === '')               { $fail('Authority is required'); continue; }
            if (mb_strlen($valid_) > 32)    { $fail('Validity/Expiry exceeds 32 characters'); continue; }
            if ($st === null)              { $fail('Status must be Active or Inactive'); continue; }

            $ids = [];
            $unknown = [];
            foreach (preg_split('/[,;\r\n]+/', $auth) as $tok) {
                $tok = trim($tok);
                if ($tok === '') continue;
                $id = ctype_digit($tok)
                    ? (in_array($tok, $authByName, true) ? $tok : null)
                    : ($authByName[mb_strtolower($tok)] ?? null);
                if ($id === null) $unknown[] = $tok; else $ids[$id] = true;
            }
            if ($unknown) { $fail('Unknown authority: ' . implode(', ', $unknown) . ' — use a name from the Authority Master'); continue; }
            if (!$ids)    { $fail('Authority is required'); continue; }

            $inactive = array_keys(array_filter($ids, fn ($v, $id) => ($authStatus[$id] ?? 'active') === 'inactive', ARRAY_FILTER_USE_BOTH));
            if ($inactive) {
                $warnings[] = ['row' => $rowNo, 'name' => $name, 'message' => 'Authority is inactive: ' . implode(', ', ClmAuthority::inactiveNames(implode(',', $inactive), (int) $user->client_id))];
            }
            if (isset($seen[$key($name)])) {
                $fail("A {$label} named \"{$name}\" already exists");
                continue;
            }

            $seen[$key($name)] = true;
            $valid[] = ['status' => $st, 
                'row'       => $rowNo,
                'name'      => $name,
                'authority' => implode(', ', array_keys($ids)),
                'auth_text' => $auth,
                'validity'  => $valid_ !== '' ? $valid_ : 'N/A',
            ];
        }

        if ($request->boolean('dry_run')) {

            return response()->json(['status' => true, 'dry_run' => true, 'summary' => ['rows' => count($request->input('rows', [])), 'valid' => count($valid), 'invalid' => count($failed)], 'failed' => $failed, 'preview' => array_slice($valid, 0, 20)]);

        }

                if ($request->attributes->get('clm_file_import') && $failed && !$request->boolean('skip_invalid')) {
            return response()->json([
                'message' => count($failed) . ' of ' . count($request->input('rows', [])) . ' rows have errors. Nothing was saved. Fix the rows and upload again, or send skip_invalid=1 to save only the valid rows.',
                'errors'  => ['rows' => ['Nothing was saved.']],
                'summary' => ['rows' => count($request->input('rows', [])), 'valid' => count($valid), 'invalid' => count($failed)],
                'failed'  => $failed,
            ], 422);
        }


        if ($valid) {
            try {
                DB::transaction(function () use ($user, $valid, $modelClass, $prefix, $validityCol, &$imported) {
                    DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();

                    $codes = ClmDocCode::allocate(
                        $prefix, $modelClass, (int) $user->client_id, $user->branch_id ?: null, count($valid)
                    );

                    $now = now();
                    $i   = 0;
                    foreach (array_chunk($valid, 500) as $chunk) {
                        $insert = [];
                        foreach ($chunk as $v) {
                            $code = $codes[$i++];
                            $insert[] = [
                                'client_id'   => $user->client_id,
                                'branch_id'   => $user->branch_id,
                                'code'        => $code,
                                'name'        => $v['name'],
                                'authority'   => $v['authority'],
                                $validityCol  => $v['validity'],
                                'status'      => $v['status'],
                                'created_by'  => $user->id,
                                'updated_by'  => $user->id,
                                'created_at'  => $now,
                                'updated_at'  => $now,
                            ];
                            $imported[] = [
                                'row'       => $v['row'],
                                'code'      => $code,
                                'name'      => $v['name'],
                                'authority' => $v['auth_text'],
                                'validity'  => $v['validity'],
                            ];
                        }
                        $modelClass::insert($insert);
                    }
                });
            } catch (\Throwable $e) {
                report($e);
                $imported = [];
                foreach ($valid as $v) {
                    $failed[] = [
                        'row'       => $v['row'],
                        'name'      => $v['name'],
                        'authority' => $v['auth_text'],
                        'validity'  => $v['validity'],
                        'reason'    => 'Could not save — import rolled back',
                    ];
                }
            }
        }

        return response()->json(['status' => true, 'imported' => $imported, 'failed' => $failed, 'warnings' => $warnings]);
    }
}
