<?php

namespace App\Support;

use App\Models\Employee;
use App\Models\HrDocumentTemplate;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

class HrTemplateMatch
{
    private static function hintCategory(?string $deptName): ?string
    {
        $name = strtolower(trim((string) $deptName));
        if ($name === '') return null;

        $itHints    = ['it', 'information technology', 'tech', 'engineering', 'software', 'devops', 'qa', 'mobile', 'data', 'product'];
        $legalHints = ['legal', 'compliance', 'governance'];

        foreach ($legalHints as $h) {
            if (str_contains($name, $h)) return 'Legal';
        }
        foreach ($itHints as $h) {
            if (str_contains($name, $h)) return 'IT';
        }
        return null;
    }

    public static function categoryForDepartment(?string $deptName): string
    {
        return self::hintCategory($deptName) ?? 'Non-IT';
    }

    public static function categoryForDepartmentId(?int $deptId, ?string $deptName = null): string
    {
        $own = self::hintCategory($deptName);
        if ($own !== null) return $own;
        if (!$deptId) return 'Non-IT';

        $seen = [];
        $row  = self::departmentRow($deptId);

        if ($row && $deptName === null) {
            $cat = self::hintCategory($row->name ?? null);
            if ($cat !== null) return $cat;
        }

        $depth = 0;
        while ($row && !empty($row->parent_id) && $depth++ < 10) {
            if (isset($seen[(int) $row->id])) break;
            $seen[(int) $row->id] = true;

            $row = self::departmentRow((int) $row->parent_id);
            if (!$row) break;

            $cat = self::hintCategory($row->name ?? null);
            if ($cat !== null) return $cat;
        }

        return 'Non-IT';
    }

    /** One department row (id, name, parent_id). A caller that read the employee's
     *  department chain ahead (primeDepartmentChain) has it in RequestMemo already. */
    private static function departmentRow(int $id): ?object
    {
        $key = 'hr-dept-row:' . $id;
        if (RequestMemo::has($key)) return RequestMemo::get($key);

        return DB::table('master_departments')->where('id', $id)->first(['id', 'name', 'parent_id']);
    }

    /**
     * The department of the employee whose id is bound, and its parents up to ten
     * levels: the rows categoryForDepartmentId() walks, as ONE query to send along
     * with others. Rows as DB::table()->first() gives them.
     */
    public static function departmentChainQuery(int $employeeId): \Illuminate\Database\Query\Builder
    {
        $chain = 'with recursive c as ('
            . 'select d.id, d.name, d.parent_id, 0 as depth from master_departments d'
            . ' where d.id = (select e.department_id from employees e where e.id = ? and e.deleted_at is null)'
            . ' union all select m.id, m.name, m.parent_id, c.depth + 1 from master_departments m'
            . ' join c on m.id = c.parent_id where c.depth < 11'
            . ') select id, name, parent_id, depth from c';

        return DB::query()->fromRaw("({$chain}) as dept_chain", [$employeeId]);
    }

    /**
     * @param array<int, array<string, mixed>> $rows from departmentChainQuery()
     * @param int|null $departmentId the employee's department_id: when no row came
     *        back it does not exist, and is remembered as such (as is a parent the
     *        chain names but did not find) so the walk does not ask again.
     */
    public static function primeDepartmentChain(array $rows, ?int $departmentId = null): void
    {
        $put = function (int $id, ?object $row) {
            $key = 'hr-dept-row:' . $id;
            if (!RequestMemo::has($key)) RequestMemo::put($key, $row);
        };
        if (!$rows && $departmentId) $put($departmentId, null);

        $found = [];
        foreach ($rows as $r) $found[(int) $r['id']] = true;
        foreach ($rows as $r) {
            $put((int) $r['id'], (object) ['id' => $r['id'], 'name' => $r['name'], 'parent_id' => $r['parent_id']]);
            // Below the depth limit the chain would have held the parent had it existed.
            if (!empty($r['parent_id']) && !isset($found[(int) $r['parent_id']]) && (int) $r['depth'] < 11) $put((int) $r['parent_id'], null);
        }
    }

    /** The trigger-point ids query() reads for a keyword, to send along with others. */
    public static function triggerIdsQuery(string $keyword): \Illuminate\Database\Query\Builder
    {
        return DB::table('master_trigger_points')->select('id')
            ->whereRaw('LOWER(TRIM(module_name)) LIKE ?', ['%' . strtolower(trim($keyword)) . '%']);
    }

    /** @param array<int, array<string, mixed>> $rows from triggerIdsQuery() */
    public static function primeTriggerIds(string $keyword, array $rows): void
    {
        $key = 'tpl-trigger:k:' . strtolower(trim($keyword));
        if (!RequestMemo::has($key)) RequestMemo::put($key, array_map(fn ($r) => $r['id'], $rows));
    }

    public static function categoryMap(): array
    {
        $rows = DB::table('master_departments')->get(['id', 'name', 'parent_id']);
        $byId = [];
        foreach ($rows as $r) $byId[(int) $r->id] = $r;

        $resolved = [];
        $resolve = function (int $id, array $seen = []) use (&$resolve, $byId, &$resolved): string {
            if (isset($resolved[$id])) return $resolved[$id];
            if (isset($seen[$id]) || !isset($byId[$id])) return 'Non-IT';

            $row = $byId[$id];
            $cat = self::hintCategory($row->name ?? null);
            if ($cat === null) {
                $seen[$id] = true;
                $cat = !empty($row->parent_id)
                    ? $resolve((int) $row->parent_id, $seen)
                    : 'Non-IT';
            }
            return $resolved[$id] = $cat;
        };

        foreach ($byId as $id => $_) $resolve($id);
        return $resolved;
    }

    public static function categoryForEmployee(Employee $emp): string
    {
        return self::categoryForDepartmentId(
            $emp->department_id ? (int) $emp->department_id : null,
            $emp->department?->name,
        );
    }

    public static function query(Employee $emp, ?string $triggerKeyword = null, ?string $exactTriggerName = null): ?Builder
    {
        $q = HrDocumentTemplate::query()
            ->where('status', 'Active')
            ->where('employee_category', self::categoryForEmployee($emp));

        $level = $emp->designation?->level;
        if ($level) $q->where('role_type', $level);

        $keyword = trim((string) $triggerKeyword);
        $exact   = trim((string) $exactTriggerName);
        if ($keyword !== '' || $exact !== '') {
            $tp = DB::table('master_trigger_points');
            if ($keyword !== '') {
                $tp->whereRaw('LOWER(TRIM(module_name)) LIKE ?', ['%' . strtolower($keyword) . '%']);
            } else {
                $tp->whereRaw('LOWER(TRIM(module_name)) = ?', [strtolower($exact)]);
            }
            // The documents bundle matches templates twice for the same keyword.
            $ids = RequestMemo::once(
                'tpl-trigger:' . ($keyword !== '' ? 'k:' . strtolower($keyword) : 'e:' . strtolower($exact)),
                fn () => $tp->pluck('id')->all(),
            );
            if (empty($ids)) return null;
            $q->whereIn('trigger_point_id', $ids);
        }

        return $q;
    }

    public static function onboardingTemplatesFor(Employee $emp)
    {
        return self::templatesForKeyword($emp, 'onboarding');
    }

    public static function exitTemplatesFor(Employee $emp)
    {
        return self::templatesForKeyword($emp, 'exit');
    }

    private static function templatesForKeyword(Employee $emp, string $keyword)
    {
        $q = self::templatesQueryForKeyword($emp, $keyword);
        if (!$q) return collect();

        return $q->get()->reject(fn ($t) => preg_match('/\b(leave|attendance)\b/i', (string) $t->name) === 1)
                 ->values();
    }

    /** The query exitTemplatesFor() / onboardingTemplatesFor() run, unrun; null when no trigger point matches. */
    public static function templatesQueryForKeyword(Employee $emp, string $keyword): ?Builder
    {
        $q = self::query($emp, $keyword);
        if (!$q) return null;

        $q->where(function ($w) use ($emp) {
            $w->whereNull('client_id')
              ->orWhere(function ($ww) use ($emp) {
                  $ww->where('client_id', $emp->client_id)
                     ->where(function ($wb) use ($emp) {
                         $wb->whereNull('branch_id')->orWhere('branch_id', $emp->branch_id);
                     });
              });
        });

        return $q;
    }
}
