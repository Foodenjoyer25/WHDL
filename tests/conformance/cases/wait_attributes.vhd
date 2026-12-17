-- @top tb
-- @why wait on / until / for with a timeout, delta cycles, and the signal attributes 'event 'active 'last_value
-- @why 'last_event 'stable 'transaction ('delayed: see nvc_delayed_initial)
library ieee; use ieee.std_logic_1164.all;
entity tb is end;
architecture sim of tb is
  signal a, b : std_logic := '0';
  signal st : boolean;
  signal tr : bit;
begin
  st <= a'stable(4 ns);
  tr <= a'transaction;
  b <= a;   -- one delta later
  a <= '1' after 10 ns, '1' after 15 ns, '0' after 20 ns, 'H' after 30 ns;
  process begin
    wait on a;
    report "a changed to " & std_logic'image(a) & ", b still " & std_logic'image(b) & ", a'event " & boolean'image(a'event);
    wait for 0 ns;
    report "one delta later b = " & std_logic'image(b);
    wait until a = '0' for 50 ns;
    report "a = 0, last_value " & std_logic'image(a'last_value) & ", a'stable " & boolean'image(a'stable);
    wait until a = 'X' for 25 ns;
    report "timeout at " & time'image(now) & ", a = " & std_logic'image(a) & ", last event " & time'image(a'last_event) & " ago";
    wait;
  end process;
  process (a) begin
    if a'active and not a'event then report "transaction without event at " & time'image(now); end if;
  end process;
end;
