-- @top tb
-- @why ieee.math_real (sqrt, sin, exp, log2, ceil, uniform); results printed as integers, since the two simulators format reals differently
library ieee; use ieee.math_real.all;
entity tb is end;
architecture sim of tb is
  signal r : real := 0.0;
begin
  process
    variable s1, s2 : positive := 42;
    variable x : real;
    variable hist : integer := 0;
  begin
    report "sqrt(2)*1e6 = " & integer'image(integer(sqrt(2.0) * 1.0e6));
    report "sin(pi/6)*1e6 = " & integer'image(integer(sin(MATH_PI / 6.0) * 1.0e6));
    report "exp(1)*1e6 = " & integer'image(integer(exp(1.0) * 1.0e6));
    report "log2(1000)*1e6 = " & integer'image(integer(log2(1000.0) * 1.0e6));
    report "ceil(2.1) = " & integer'image(integer(ceil(2.1))) & ", floor(-2.1) = " & integer'image(integer(floor(-2.1)));
    for i in 1 to 1000 loop
      uniform(s1, s2, x);
      if x < 0.5 then hist := hist + 1; end if;
    end loop;
    report "uniform below 0.5: " & integer'image(hist) & " of 1000";
    for i in 1 to 4 loop r <= real(i) * 0.25; wait for 1 ns; end loop;
    wait;
  end process;
end;
