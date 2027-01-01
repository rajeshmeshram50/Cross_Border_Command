<?php

use App\Models\Module;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    private const SLUG = 'sales.closed_leads';
    private const COPY_FROM = 'sales.workplace';
    private const SHIPMENT_360 = ['developers', 'developers.ops', 'developers.shipment'];
    private const FLAGS = ['can_view', 'can_add', 'can_edit', 'can_delete', 'can_export', 'can_import', 'can_approve'];

    public function up(): void
    {
        DB::transaction(function () {
            DB::table('modules')->whereIn('slug', self::SHIPMENT_360)->update(['is_active' => false, 'updated_at' => now()]);
            $this->addClosedLeads();
        });
        Module::forgetSlugMap();
    }

    private function addClosedLeads(): void
    {
        $parentId = DB::table('modules')->where('slug', 'sales.operations')->value('id');
        if (!$parentId) return;

        $moduleId = DB::table('modules')->where('slug', self::SLUG)->value('id')
            ?: DB::table('modules')->insertGetId([
                'parent_id'   => $parentId,
                'name'        => 'Closed Leads',
                'slug'        => self::SLUG,
                'icon'        => 'BadgeCheck',
                'description' => 'Closed opportunities that reached shipment',
                'sort_order'  => 8,
                'is_active'   => true,
                'is_default'  => false,
                'created_at'  => now(),
                'updated_at'  => now(),
            ]);

        $fromId = DB::table('modules')->where('slug', self::COPY_FROM)->value('id');
        if (!$fromId) return;

        $this->copyRows('permissions', ['user_id'], ['user_id', 'client_id', 'branch_id', 'role', 'granted_by', 'is_auto', ...self::FLAGS], $fromId, $moduleId);
        $this->copyRows('department_permissions', ['client_id', 'department_id'], ['client_id', 'department_id', 'granted_by', 'is_auto', ...self::FLAGS], $fromId, $moduleId);
        $this->copyRows('plan_modules', ['plan_id'], ['plan_id', 'access_level', 'usage_limit'], $fromId, $moduleId);
    }

    private function copyRows(string $table, array $key, array $columns, int $fromId, int $moduleId): void
    {
        $keyOf = fn ($r) => implode('|', array_map(fn ($k) => $r->$k, $key));
        $have  = DB::table($table)->where('module_id', $moduleId)->get($key)->mapWithKeys(fn ($r) => [$keyOf($r) => true])->all();

        $rows = [];
        foreach (DB::table($table)->where('module_id', $fromId)->get() as $r) {
            if (isset($have[$keyOf($r)])) continue;
            $have[$keyOf($r)] = true;
            $row = ['module_id' => $moduleId, 'created_at' => now(), 'updated_at' => now()];
            foreach ($columns as $c) $row[$c] = $r->$c;
            $rows[] = $row;
        }
        foreach (array_chunk($rows, 500) as $chunk) DB::table($table)->insert($chunk);
    }

    public function down(): void
    {
        DB::transaction(function () {
            $id = DB::table('modules')->where('slug', self::SLUG)->value('id');
            if ($id) {
                foreach (['permissions', 'department_permissions', 'plan_modules'] as $t) DB::table($t)->where('module_id', $id)->delete();
                DB::table('modules')->where('id', $id)->delete();
            }
            DB::table('modules')->whereIn('slug', self::SHIPMENT_360)->update(['is_active' => true, 'updated_at' => now()]);
        });
        Module::forgetSlugMap();
    }
};
