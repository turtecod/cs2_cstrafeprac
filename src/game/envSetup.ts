import { Console, GameRules } from "cs_script/point_script";

export function configurePracticeEnvironment(): void {
  Console.SetConvar("sv_infinite_ammo", 1);
  Console.SetConvar("mp_autoteambalance", false);
  Console.SetConvar("mp_limitteams", 0);
  Console.SetConvar("mp_freezetime", 0);
  Console.SetConvar("mp_ignore_round_win_conditions", true);
  Console.SetConvar("mp_respawn_on_death_ct", true);
  Console.SetConvar("mp_respawn_on_death_t", true);
  Console.SetConvar("bot_join_team", "T");
  Console.SetConvar("bot_join_after_player", true);
  Console.SetConvar("bot_stop", "1");
  Console.SetConvar("bot_dont_shoot", true);
  Console.SetConvar("bot_quota_mode", "normal");
  Console.SetConvar("bot_quota", 1);
}

export function prepareRound(): void {
  if (GameRules.IsWarmupPeriod()) {
    GameRules.EndWarmup();
    return;
  }
  GameRules.SetRoundRemainingTime(60 * 60);
}
