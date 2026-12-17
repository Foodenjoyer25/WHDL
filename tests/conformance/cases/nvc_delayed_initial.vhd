-- @top tb
-- @ghdl differs NVC bug: before time T, S'DELAYED(T) has the type's leftmost value ('0', integer'low) instead of S's initial value ('1', 7), as the LRM requires and GHDL does
-- @why the initial value of the implicit signal S'DELAYED(T)
entity tb is end;
architecture sim of tb is
  signal s : bit := '1';
  signal i : integer := 7;
  signal ds : bit;
begin
  s <= '0' after 10 ns;
  ds <= s'delayed(3 ns);
  process begin
    wait for 1 ns;
    report "s'delayed(3 ns) at 1 ns = " & bit'image(s'delayed(3 ns)) & ", i'delayed(3 ns) = " & integer'image(i'delayed(3 ns));
    wait;
  end process;
end;
