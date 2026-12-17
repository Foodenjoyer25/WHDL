-- @top tb
-- @expect failure
-- @why note and warning keep running; an assertion of severity error ends the run (the client's default exit severity)
entity tb is end;
architecture sim of tb is
  signal n : integer := 0;
begin
  n <= 1 after 5 ns, 2 after 10 ns, 3 after 15 ns, 4 after 20 ns;
  process (n) begin
    report "n is " & integer'image(n) severity note;
    assert n < 2 report "n reached " & integer'image(n) severity warning;
    assert n < 3 report "n too large: " & integer'image(n) severity error;
  end process;
end;
