<?php

namespace App\Console\Commands;

use Carbon\Carbon;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Oct + Nov 2026 attendance, punches and leave for the 15 "Payroll QA Branch" employees
 * (EMP-001..015), one payroll / leave scenario each, plus backdating the QA advances so
 * October payroll recovers them. Dry run by default; --apply writes. Safe to re-run:
 * it replaces its own rows for those employees and months.
 */
class SeedQaOctNov extends Command
{
    protected $signature = 'hr:seed-qa-oct-nov
        {--apply      : Write. Without this the command only prints the plan}
        {--client=32  : client_id}
        {--branch=156 : branch_id}';

    protected $description = 'Seed Oct/Nov 2026 attendance, leave and advance recovery dates for the Payroll QA Branch';

    private const TZ     = 'Asia/Kolkata';
    private const FIRST  = '2026-10-01';
    private const LAST   = '2026-11-30';
    private const TAG    = 'QA seed: ';
    private const PAID   = 'QAPL';
    private const UNPAID = 'QALWP';

    /** code => [Oct scenario, Nov scenario] */
    private array $scenario = [
        'EMP-001' => ['Shift change General to Morning from 16 Oct', 'On time (Morning shift)'],
        'EMP-002' => ['On time', 'Leave + OT: 2 paid leave days, 5 days out 20:00 (OT 1.5x)'],
        'EMP-003' => ['Late 3 times', 'Saturday leave (Sat is weekly off, 0 days)'],
        'EMP-004' => ['Late 4 times', 'Sunday leave (weekly off, 0 days)'],
        'EMP-005' => ['Late in + late out on 3 days', 'Sandwich: unpaid Sat 14 to Mon 16 Nov'],
        'EMP-006' => ['Daily late 30 min + out 21:30', 'Sandwich rotational: unpaid Fri 13 to Mon 16 Nov'],
        'EMP-007' => ['5 days paid leave 12 to 16 Oct', 'Fri + Sat paid leave 20 to 21 Nov'],
        'EMP-008' => ['Holiday + present (works 2 Oct)', 'Leave 1, paid 1 (18 Nov)'],
        'EMP-009' => ['Holiday + leave: 19 to 21 Oct over Dussehra', 'Leave 3, paid 2 (10, 11 paid; 12 unpaid)'],
        'EMP-010' => ['OT 1.5x: 5 days out 23:30', 'Unpaid leave 2 days (18, 19 Nov)'],
        'EMP-011' => ['2 half days (night shift)', 'OT 2x: 5 nights out 08:00'],
        'EMP-012' => ['OT 2.5x: 5 days out 22:00', 'Biometric missing punch (18 Nov, in only)'],
        'EMP-013' => ['Regularization: 15 Oct has no out punch', 'Weekly off paid + holiday 24 Nov absent'],
        'EMP-014' => ['Joiner 15 Oct (prorated)', 'On time'],
        'EMP-015' => ['Not joined yet', 'Joiner 1 Nov (full month)'],
    ];

    public function handle(): int
    {
        $apply  = (bool) $this->option('apply');
        $client = (int) $this->option('client');
        $branch = (int) $this->option('branch');
        $this->info(($apply ? 'APPLY' : 'DRY RUN') . " - client $client / branch $branch / " . self::FIRST . '..' . self::LAST);

        $shifts = [];
        foreach (json_decode((string) DB::table('branches')->where('id', $branch)->where('client_id', $client)->value('shifts'), true) ?: [] as $s) {
            $shifts[$s['name']] = [$s['start'], $s['end']];
        }
        foreach (['General Shift', 'Morning Shift', 'Evening Shift', 'Night Shift', 'Rotational Shift'] as $need) {
            if (!isset($shifts[$need])) { $this->error("Branch $branch has no '$need'"); return 1; }
        }

        $emp = [];
        foreach (array_keys($this->scenario) as $code) {
            $r = DB::table('employees')->where('emp_code', $code)->where('client_id', $client)
                ->where('branch_id', $branch)->whereNull('deleted_at')
                ->first(['id', 'user_id', 'shift', 'weekly_off', 'date_of_joining', 'holiday_group_id']);
            if (!$r) { $this->error("$code not found in client $client / branch $branch"); return 1; }
            $emp[$code] = $r;
        }

        $types = DB::table('master_leave_types')->where('client_id', $client)->where('branch_id', $branch)
            ->whereIn('short_code', [self::PAID, self::UNPAID])->pluck('id', 'short_code');
        if (!isset($types[self::PAID], $types[self::UNPAID])) { $this->error('Leave types QAPL / QALWP missing'); return 1; }

        $holidays = DB::table('holidays')->where('holiday_group_id', $emp['EMP-001']->holiday_group_id)
            ->whereBetween('date', [self::FIRST, self::LAST])->pluck('name', 'date')
            ->mapWithKeys(fn ($n, $d) => [substr((string) $d, 0, 10) => $n])->all();

        $managerUser = (int) $emp['EMP-001']->user_id;
        [$days, $leaves] = $this->plan($emp, $shifts, $holidays, $types->all());

        $rows = [];
        foreach ($this->scenario as $code => [$oct, $nov]) {
            $rows[] = [$code, $emp[$code]->shift, $emp[$code]->weekly_off, count($days[$code]), count($leaves[$code]), $oct, $nov];
        }
        $this->table(['Code', 'Shift', 'Weekly off', 'Att days', 'Leave', 'October', 'November'], $rows);
        $this->line('holidays: ' . implode(', ', array_map(fn ($d, $n) => "$d $n", array_keys($holidays), $holidays)));

        $adv = DB::table('advance_requests')->where('client_id', $client)
            ->whereIn('employee_id', array_map(fn ($e) => $e->id, $emp))
            ->where('reason', 'like', 'QA E%')->orderBy('id')
            ->get(['id', 'advance_no', 'employee_id', 'hr_status', 'recovery_start', 'reason']);
        $this->line('advances to backdate (requested 2026-09-25, recovery from 2026-10-01): '
            . $adv->map(fn ($a) => "{$a->advance_no} [{$a->hr_status}]")->implode(', '));

        if (!$apply) { $this->comment('Dry run. Re-run with --apply to write.'); return 0; }

        $locked = DB::table('payroll_periods')->where('client_id', $client)
            ->where(fn ($q) => $q->where('branch_id', $branch)->orWhereNull('branch_id'))
            ->where('status', 'locked')
            ->where('period_start', '<=', self::LAST)->where('period_end', '>=', self::FIRST)->exists();
        if ($locked) { $this->error('Oct/Nov payroll is already locked for this branch - not touching it.'); return 1; }

        DB::transaction(function () use ($client, $branch, $emp, $days, $leaves, $adv, $managerUser) {
            $ids = array_map(fn ($e) => $e->id, $emp);
            $old = DB::table('attendances')->whereIn('employee_id', $ids)
                ->whereBetween('attendance_date', [self::FIRST, self::LAST])->pluck('id');
            foreach ($old->chunk(500) as $c) {
                DB::table('attendance_punches')->whereIn('attendance_id', $c->all())->delete();
                DB::table('attendances')->whereIn('id', $c->all())->delete();
            }
            DB::table('leave_requests')->whereIn('employee_id', $ids)->where('reason', 'like', self::TAG . '%')->delete();

            // Shift change scenario: Ritika is on the Morning shift from 16 Oct.
            DB::table('employees')->where('id', $emp['EMP-001']->id)->update(['shift' => 'Morning Shift', 'updated_at' => now()]);

            $nAtt = 0; $nPunch = 0;
            foreach ($days as $code => $list) {
                $e = $emp[$code];
                foreach ($list as $date => $d) {
                    $cin  = $d['in'] ? $this->utc($date, $d['in']) : null;
                    $cout = $d['out'] ? $this->utc($d['out_date'] ?? $date, $d['out']) : null;
                    $attId = DB::table('attendances')->insertGetId([
                        'client_id' => $client, 'branch_id' => $branch,
                        'employee_id' => $e->id, 'user_id' => $e->user_id,
                        'attendance_date' => $date, 'status' => $d['status'],
                        'shift_name' => $d['shift'], 'shift_start' => $d['start'], 'shift_end' => $d['end'],
                        'check_in_at' => $cin, 'check_out_at' => $cout,
                        'check_in_method' => $cin ? 'device' : null, 'check_out_method' => $cout ? 'device' : null,
                        'created_at' => now(), 'updated_at' => now(),
                    ]);
                    $nAtt++;
                    foreach ([[$cin, 'in', 'Check In'], [$cout, 'out', 'Check Out']] as [$at, $dir, $label]) {
                        if (!$at) continue;
                        DB::table('attendance_punches')->insert([
                            'attendance_id' => $attId, 'employee_id' => $e->id, 'punched_at' => $at,
                            'direction' => $dir, 'label' => $label, 'method' => 'device',
                            'created_at' => now(), 'updated_at' => now(),
                        ]);
                        $nPunch++;
                    }
                }
            }

            $nLeave = 0;
            foreach ($leaves as $code => $list) {
                $e = $emp[$code];
                foreach ($list as $l) {
                    $at = Carbon::parse($l['from'], self::TZ)->subDays(7)->setTime(10, 0)->utc();
                    DB::table('leave_requests')->insert([
                        'client_id' => $client, 'branch_id' => $branch, 'employee_id' => $e->id,
                        'leave_type_id' => $l['type'], 'from_date' => $l['from'], 'to_date' => $l['to'],
                        'days' => $l['days'], 'day_type' => $l['day_type'],
                        'reason' => self::TAG . $l['why'], 'status' => 'Approved',
                        'approved_by' => $code === 'EMP-001' ? null : $managerUser, 'approved_at' => $at->copy()->addHours(2),
                        'approver_comment' => 'Approved', 'created_by' => $e->user_id,
                        'created_at' => $at, 'updated_at' => $at,
                    ]);
                    $nLeave++;
                }
            }

            foreach ($adv as $a) {
                DB::table('advance_requests')->where('id', $a->id)
                    ->update(['requested_date' => '2026-09-25', 'recovery_start' => '2026-10-01', 'updated_at' => now()]);
            }

            $this->info("Wrote $nAtt attendance days, $nPunch punches, $nLeave leave requests, backdated {$adv->count()} advances.");
        });

        $this->info('Done. Run October payroll first, then November.');
        return 0;
    }

    private function utc(string $date, string $time): string
    {
        return Carbon::parse("$date $time", self::TZ)->utc()->toDateTimeString();
    }

    private function isOff(string $pattern, string $iso): bool
    {
        return \App\Support\WeekOff::isOff($pattern, Carbon::parse($iso));
    }

    private function plan(array $emp, array $shifts, array $holidays, array $types): array
    {
        $all = [];
        for ($d = Carbon::parse(self::FIRST); $d->lte(Carbon::parse(self::LAST)); $d->addDay()) {
            $all[] = $d->toDateString();
        }
        $add = fn (string $t, int $min) => Carbon::parse("2000-01-01 $t")->addMinutes($min)->format('H:i');
        $paid = $types[self::PAID];
        $unpaid = $types[self::UNPAID];

        $days = []; $leaves = [];
        foreach ($this->scenario as $code => $_) {
            $e = $emp[$code];
            $doj = substr((string) $e->date_of_joining, 0, 10);
            $shiftOf = fn (string $iso) => $code === 'EMP-001'
                ? ($iso < '2026-10-16' ? 'General Shift' : 'Morning Shift')
                : $e->shift;

            $work = array_values(array_filter($all, fn ($iso) => $iso >= $doj
                && !$this->isOff((string) $e->weekly_off, $iso) && !isset($holidays[$iso])));

            $plan = [];
            foreach ($work as $iso) {
                $name = $shiftOf($iso);
                [$s, $en] = $shifts[$name];
                $plan[$iso] = ['shift' => $name, 'start' => $s, 'end' => $en, 'in' => $add($s, -5), 'out' => $en, 'status' => 'Present'];
            }
            $lv = [];
            $leave = function (string $from, string $to, float $n, int $type, string $why, string $dayType = 'full') use (&$lv, &$plan) {
                $lv[] = ['from' => $from, 'to' => $to, 'days' => $n, 'type' => $type, 'why' => $why, 'day_type' => $dayType];
                for ($d = Carbon::parse($from); $d->lte(Carbon::parse($to)); $d->addDay()) unset($plan[$d->toDateString()]);
            };
            $oct = array_values(array_filter(array_keys($plan), fn ($i) => $i < '2026-11-01'));
            $nov = array_values(array_filter(array_keys($plan), fn ($i) => $i >= '2026-11-01'));
            $set = function (array $dates, callable $fn) use (&$plan) { foreach ($dates as $i) if (isset($plan[$i])) $plan[$i] = $fn($plan[$i]); };

            switch ($code) {
                case 'EMP-002':
                    $leave('2026-11-12', '2026-11-13', 2, $paid, 'Leave + OT - paid leave 12-13 Nov');
                    $set(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'], fn ($p) => ['out' => '20:00'] + $p);
                    break;
                case 'EMP-003':
                    $set(array_slice($oct, 0, 3), fn ($p) => ['in' => $add($p['start'], 30)] + $p);
                    $leave('2026-11-14', '2026-11-14', 0, $paid, 'Saturday leave on weekly off');
                    break;
                case 'EMP-004':
                    $set(array_slice($oct, 0, 4), fn ($p) => ['in' => $add($p['start'], 30)] + $p);
                    $leave('2026-11-15', '2026-11-15', 0, $paid, 'Sunday leave on weekly off');
                    break;
                case 'EMP-005':
                    $set(array_slice($oct, 0, 3), fn ($p) => ['in' => $add($p['start'], 30), 'out' => $add($p['end'], 30)] + $p);
                    $leave('2026-11-14', '2026-11-16', 2, $unpaid, 'Sandwich - unpaid Sat to Mon around Sunday');
                    break;
                case 'EMP-006':
                    $set($oct, fn ($p) => ['in' => $add($p['start'], 30), 'out' => '21:30'] + $p);
                    $leave('2026-11-13', '2026-11-16', 2, $unpaid, 'Sandwich rotational - unpaid Fri to Mon around 2nd Sat + Sun');
                    break;
                case 'EMP-007':
                    $leave('2026-10-12', '2026-10-16', 5, $paid, '5 days paid leave');
                    $leave('2026-11-20', '2026-11-21', 2, $paid, 'Fri + Sat paid leave');
                    break;
                case 'EMP-008':
                    [$s, $en] = $shifts[$e->shift];
                    $plan['2026-10-02'] = ['shift' => $e->shift, 'start' => $s, 'end' => $en, 'in' => $add($s, -5), 'out' => $en, 'status' => 'Present'];
                    ksort($plan);
                    $leave('2026-11-18', '2026-11-18', 1, $paid, 'Leave 1 paid 1');
                    break;
                case 'EMP-009':
                    $leave('2026-10-19', '2026-10-21', 2, $paid, 'Holiday + leave - 19 to 21 Oct over Dussehra');
                    $leave('2026-11-10', '2026-11-11', 2, $paid, 'Leave 3 paid 2 - paid part');
                    $leave('2026-11-12', '2026-11-12', 1, $unpaid, 'Leave 3 paid 2 - unpaid part');
                    break;
                case 'EMP-010':
                    $set(['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'], fn ($p) => ['out' => '23:30'] + $p);
                    $leave('2026-11-18', '2026-11-19', 2, $unpaid, 'Unpaid leave 2 days');
                    break;
                case 'EMP-011':
                    $set(['2026-10-06', '2026-10-07'], fn ($p) => ['out' => '02:00', 'status' => 'Half Day'] + $p);
                    $set(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'], fn ($p) => ['out' => '08:00'] + $p);
                    break;
                case 'EMP-012':
                    $set(['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'], fn ($p) => ['out' => '22:00'] + $p);
                    $set(['2026-11-18'], fn ($p) => ['out' => null] + $p);
                    break;
                case 'EMP-013':
                    $set(['2026-10-15'], fn ($p) => ['out' => null] + $p);
                    break;
            }

            foreach ($plan as $iso => &$p) {
                if ($p['out'] !== null && $p['out'] < $p['in']) {
                    $p['out_date'] = Carbon::parse($iso)->addDay()->toDateString();
                }
            }
            unset($p);
            $days[$code] = $plan;
            $leaves[$code] = $lv;
        }
        return [$days, $leaves];
    }
}
